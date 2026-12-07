-- ============================================================================
-- KOVA Client & Service Provider Invitation Flow Migration (006)
-- Adds proposal_invitations table, duplicate prevention, token-hashed preview,
-- verified email claim RPC, and participant authorization refinements.
-- ============================================================================

-- Ensure current_user_email falls back cleanly to JWT email claim
CREATE OR REPLACE FUNCTION public.current_user_email()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT lower(email) FROM public.profiles WHERE id = auth.uid()),
    lower(NULLIF(auth.jwt() ->> 'email', ''))
  );
$$;

-- ----------------------------------------------------------------------------
-- 1. proposal_invitations
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.proposal_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id uuid NOT NULL REFERENCES public.proposals(id) ON DELETE CASCADE,
  inviter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  invitee_email text NOT NULL,
  invitee_role text NOT NULL DEFAULT 'provider' CHECK (invitee_role IN ('client', 'provider')),
  token_hash text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'expired')),
  recipient_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  recipient_exists_at_invite boolean NOT NULL DEFAULT false,
  email_sent_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '14 days'),
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_proposal_invitations_unique_pair
  ON public.proposal_invitations (proposal_id, lower(invitee_email));

CREATE INDEX IF NOT EXISTS idx_proposal_invitations_email_status
  ON public.proposal_invitations (lower(invitee_email), status);

CREATE INDEX IF NOT EXISTS idx_proposal_invitations_recipient
  ON public.proposal_invitations (recipient_user_id);

DROP TRIGGER IF EXISTS trg_proposal_invitations_updated_at ON public.proposal_invitations;
CREATE TRIGGER trg_proposal_invitations_updated_at
  BEFORE UPDATE ON public.proposal_invitations
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Update participant helper to also recognize verified invitee link/email
CREATE OR REPLACE FUNCTION public.is_proposal_participant(p_proposal_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.proposals p
    WHERE p.id = p_proposal_id
      AND (
        p.client_id = auth.uid()
        OR p.provider_id = auth.uid()
        OR p.created_by = auth.uid()
        OR (
          p.counterparty_email IS NOT NULL
          AND lower(p.counterparty_email) = public.current_user_email()
        )
        OR EXISTS (
          SELECT 1
          FROM public.proposal_invitations pi
          WHERE pi.proposal_id = p.id
            AND (
              pi.recipient_user_id = auth.uid()
              OR lower(pi.invitee_email) = public.current_user_email()
            )
        )
      )
  );
$$;

ALTER TABLE public.proposal_invitations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "proposal_invitations_select_participants" ON public.proposal_invitations;
CREATE POLICY "proposal_invitations_select_participants"
  ON public.proposal_invitations FOR SELECT
  TO authenticated
  USING (
    inviter_id = auth.uid()
    OR recipient_user_id = auth.uid()
    OR lower(invitee_email) = public.current_user_email()
    OR public.is_proposal_participant(proposal_id)
  );

DROP POLICY IF EXISTS "proposal_invitations_insert_inviter" ON public.proposal_invitations;
CREATE POLICY "proposal_invitations_insert_inviter"
  ON public.proposal_invitations FOR INSERT
  TO authenticated
  WITH CHECK (
    inviter_id = auth.uid()
    AND public.is_proposal_participant(proposal_id)
  );

DROP POLICY IF EXISTS "proposal_invitations_update_participants" ON public.proposal_invitations;
CREATE POLICY "proposal_invitations_update_participants"
  ON public.proposal_invitations FOR UPDATE
  TO authenticated
  USING (public.is_proposal_participant(proposal_id))
  WITH CHECK (public.is_proposal_participant(proposal_id));

REVOKE ALL ON public.proposal_invitations FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.proposal_invitations TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. RPC: create_proposal_invitation
-- Securely resolves existing KOVA accounts without exposing profiles table,
-- enforces duplicate-invite protection, binds existing recipient, and notifies.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_proposal_invitation(
  p_proposal_id uuid,
  p_invitee_email text,
  p_invitee_role text,
  p_token_hash text,
  p_expires_in_days integer DEFAULT 14
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_caller_email text := public.current_user_email();
  v_email text := lower(trim(COALESCE(p_invitee_email, '')));
  v_role text := COALESCE(p_invitee_role, 'provider');
  v_prop public.proposals%ROWTYPE;
  v_existing public.proposal_invitations%ROWTYPE;
  v_recipient_id uuid;
  v_inv_id uuid;
  v_expires_at timestamptz := now() + make_interval(days => GREATEST(1, LEAST(COALESCE(p_expires_in_days, 14), 60)));
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to create an invitation.';
  END IF;

  IF v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Provide a valid recipient email address.';
  END IF;

  IF v_role NOT IN ('client', 'provider') THEN
    RAISE EXCEPTION 'Invalid invitation role.';
  END IF;

  IF p_token_hash IS NULL OR char_length(trim(p_token_hash)) < 32 THEN
    RAISE EXCEPTION 'Valid invitation token hash is required.';
  END IF;

  IF v_caller_email IS NOT NULL AND v_email = v_caller_email THEN
    RAISE EXCEPTION 'You cannot invite your own email address.';
  END IF;

  SELECT * INTO v_prop
  FROM public.proposals
  WHERE id = p_proposal_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Proposal not found.';
  END IF;

  IF v_prop.created_by <> v_caller_id
     AND COALESCE(v_prop.client_id, '00000000-0000-0000-0000-000000000000'::uuid) <> v_caller_id
     AND COALESCE(v_prop.provider_id, '00000000-0000-0000-0000-000000000000'::uuid) <> v_caller_id THEN
    RAISE EXCEPTION 'Not authorized to invite counterparties to this proposal.';
  END IF;

  IF v_prop.status IN ('accepted', 'declined') THEN
    RAISE EXCEPTION 'Cannot send invitations for a finalized or declined proposal.';
  END IF;

  -- Check duplicate invitation for the same proposal + email
  SELECT * INTO v_existing
  FROM public.proposal_invitations
  WHERE proposal_id = p_proposal_id
    AND lower(invitee_email) = v_email;

  IF FOUND THEN
    IF v_existing.status IN ('pending', 'accepted') AND v_existing.expires_at > now() THEN
      RAISE EXCEPTION 'Duplicate invitation blocked: an active invitation already exists for % on this proposal.', v_email;
    END IF;
    IF v_existing.status = 'declined' THEN
      RAISE EXCEPTION 'This recipient has already declined the invitation for this proposal.';
    END IF;

    -- Refresh expired invitation in place
    SELECT id INTO v_recipient_id
    FROM public.profiles
    WHERE lower(email) = v_email
    LIMIT 1;

    IF v_recipient_id = v_caller_id THEN
      RAISE EXCEPTION 'You cannot invite your own account.';
    END IF;

    UPDATE public.proposal_invitations
    SET token_hash = p_token_hash,
        status = 'pending',
        recipient_user_id = v_recipient_id,
        recipient_exists_at_invite = (v_recipient_id IS NOT NULL),
        expires_at = v_expires_at,
        responded_at = NULL,
        email_sent_at = NULL
    WHERE id = v_existing.id
    RETURNING id INTO v_inv_id;
  ELSE
    -- Prevent inviting a different second email while another pending/accepted invite is active on the proposal
    IF EXISTS (
      SELECT 1 FROM public.proposal_invitations
      WHERE proposal_id = p_proposal_id
        AND status IN ('pending', 'accepted')
        AND expires_at > now()
    ) THEN
      RAISE EXCEPTION 'This proposal already has an active pending or accepted counterparty invitation.';
    END IF;

    SELECT id INTO v_recipient_id
    FROM public.profiles
    WHERE lower(email) = v_email
    LIMIT 1;

    IF v_recipient_id = v_caller_id THEN
      RAISE EXCEPTION 'You cannot invite your own account.';
    END IF;

    INSERT INTO public.proposal_invitations (
      proposal_id,
      inviter_id,
      invitee_email,
      invitee_role,
      token_hash,
      status,
      recipient_user_id,
      recipient_exists_at_invite,
      expires_at
    ) VALUES (
      p_proposal_id,
      v_caller_id,
      v_email,
      v_role,
      p_token_hash,
      'pending',
      v_recipient_id,
      (v_recipient_id IS NOT NULL),
      v_expires_at
    )
    RETURNING id INTO v_inv_id;
  END IF;

  -- Bind counterparty_email and existing recipient UUID onto proposal
  UPDATE public.proposals
  SET counterparty_email = v_email,
      provider_id = CASE
        WHEN v_role = 'provider' AND v_recipient_id IS NOT NULL AND provider_id IS NULL AND COALESCE(client_id, '00000000-0000-0000-0000-000000000000'::uuid) <> v_recipient_id
          THEN v_recipient_id
        ELSE provider_id
      END,
      client_id = CASE
        WHEN v_role = 'client' AND v_recipient_id IS NOT NULL AND client_id IS NULL AND COALESCE(provider_id, '00000000-0000-0000-0000-000000000000'::uuid) <> v_recipient_id
          THEN v_recipient_id
        ELSE client_id
      END
  WHERE id = p_proposal_id;

  -- Send in-app notification immediately if user already has a KOVA account
  IF v_recipient_id IS NOT NULL THEN
    INSERT INTO public.notifications (
      user_id,
      title,
      description,
      category,
      target_path
    ) VALUES (
      v_recipient_id,
      format('Proposal invitation: %s', v_prop.reference_code),
      format('You were invited to review "%s" ($%s).', v_prop.title, trim(to_char(v_prop.total_budget, '999,999,990.00'))),
      'proposal',
      format('/proposals/%s', p_proposal_id)
    );
  END IF;

  RETURN jsonb_build_object(
    'invitation_id', v_inv_id,
    'proposal_id', p_proposal_id,
    'invitee_email', v_email,
    'invitee_role', v_role,
    'recipient_exists', (v_recipient_id IS NOT NULL),
    'recipient_user_id', v_recipient_id,
    'status', 'pending',
    'expires_at', v_expires_at
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. RPC: lookup_invitation_preview
-- Non-sensitive metadata lookup by SHA-256 token hash for registration landing.
-- Never returns full budgets, milestones, or raw counterparty PII.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lookup_invitation_preview(p_token_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv public.proposal_invitations%ROWTYPE;
  v_prop public.proposals%ROWTYPE;
  v_inviter public.profiles%ROWTYPE;
  v_local text;
  v_domain text;
  v_masked text;
  v_effective_status text;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT * INTO v_inv
  FROM public.proposal_invitations
  WHERE token_hash = p_token_hash;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT * INTO v_prop FROM public.proposals WHERE id = v_inv.proposal_id;
  SELECT * INTO v_inviter FROM public.profiles WHERE id = v_inv.inviter_id;

  v_effective_status := CASE
    WHEN v_inv.status = 'pending' AND v_inv.expires_at <= now() THEN 'expired'
    ELSE v_inv.status
  END;

  v_local := split_part(v_inv.invitee_email, '@', 1);
  v_domain := split_part(v_inv.invitee_email, '@', 2);
  v_masked := left(v_local, 1) || '***@' || v_domain;

  RETURN jsonb_build_object(
    'found', true,
    'status', v_effective_status,
    'invitee_role', v_inv.invitee_role,
    'masked_email', v_masked,
    'proposal_title', COALESCE(v_prop.title, 'KOVA Project Proposal'),
    'reference_code', COALESCE(v_prop.reference_code, ''),
    'inviter_name', COALESCE(v_inviter.full_name, 'KOVA Member'),
    'inviter_org', COALESCE(v_inviter.organization, ''),
    'expires_at', v_inv.expires_at
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. RPC: claim_pending_proposal_invitations
-- Associates pending invitations & proposals with a verified user's account.
-- Rejects email-mismatched invite links and unverified accounts.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_pending_proposal_invitations(p_token_hash text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_auth_email text;
  v_confirmed_at timestamptz;
  v_token_inv public.proposal_invitations%ROWTYPE;
  v_row RECORD;
  v_claimed_ids uuid[] := '{}';
  v_focus_id uuid := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT lower(email), email_confirmed_at
  INTO v_auth_email, v_confirmed_at
  FROM auth.users
  WHERE id = v_uid;

  IF v_auth_email IS NULL THEN
    RETURN jsonb_build_object('claimed_count', 0, 'proposal_ids', '[]'::jsonb, 'requires_verification', true);
  END IF;

  IF v_confirmed_at IS NULL THEN
    RETURN jsonb_build_object('claimed_count', 0, 'proposal_ids', '[]'::jsonb, 'requires_verification', true);
  END IF;

  -- Expire stale pending invitations targeting this email
  UPDATE public.proposal_invitations
  SET status = 'expired'
  WHERE lower(invitee_email) = v_auth_email
    AND status = 'pending'
    AND expires_at <= now();

  -- Validate explicit token if provided
  IF p_token_hash IS NOT NULL AND trim(p_token_hash) <> '' THEN
    SELECT * INTO v_token_inv
    FROM public.proposal_invitations
    WHERE token_hash = trim(p_token_hash);

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Invitation token is invalid or no longer exists.';
    END IF;

    IF lower(v_token_inv.invitee_email) <> v_auth_email THEN
      RAISE EXCEPTION 'This invitation was issued to a different email address.';
    END IF;

    IF v_token_inv.status = 'expired' OR (v_token_inv.status = 'pending' AND v_token_inv.expires_at <= now()) THEN
      UPDATE public.proposal_invitations SET status = 'expired' WHERE id = v_token_inv.id;
      RETURN jsonb_build_object('claimed_count', 0, 'expired', true, 'proposal_ids', '[]'::jsonb);
    END IF;

    v_focus_id := v_token_inv.proposal_id;
  END IF;

  -- Bind all non-expired invitations matching the verified user's email
  FOR v_row IN
    SELECT pi.id AS inv_id, pi.proposal_id, pi.invitee_role, pi.status AS inv_status,
           p.title, p.reference_code, p.total_budget, p.client_id, p.provider_id
    FROM public.proposal_invitations pi
    JOIN public.proposals p ON p.id = pi.proposal_id
    WHERE lower(pi.invitee_email) = v_auth_email
      AND pi.status <> 'expired'
      AND (pi.recipient_user_id IS NULL OR p.provider_id IS NULL OR p.client_id IS NULL)
  LOOP
    UPDATE public.proposal_invitations
    SET recipient_user_id = v_uid
    WHERE id = v_row.inv_id
      AND recipient_user_id IS NULL;

    UPDATE public.proposals
    SET provider_id = CASE
          WHEN v_row.invitee_role = 'provider' AND provider_id IS NULL AND COALESCE(client_id, '00000000-0000-0000-0000-000000000000'::uuid) <> v_uid
            THEN v_uid
          ELSE provider_id
        END,
        client_id = CASE
          WHEN v_row.invitee_role = 'client' AND client_id IS NULL AND COALESCE(provider_id, '00000000-0000-0000-0000-000000000000'::uuid) <> v_uid
            THEN v_uid
          ELSE client_id
        END
    WHERE id = v_row.proposal_id;

    -- Backfill notification for newly registered user if none exists yet for this proposal
    IF NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = v_uid
        AND n.target_path = format('/proposals/%s', v_row.proposal_id)
    ) THEN
      INSERT INTO public.notifications (user_id, title, description, category, target_path)
      VALUES (
        v_uid,
        format('Proposal invitation: %s', v_row.reference_code),
        format('You were invited to review "%s" ($%s).', v_row.title, trim(to_char(v_row.total_budget, '999,999,990.00'))),
        'proposal',
        format('/proposals/%s', v_row.proposal_id)
      );
    END IF;

    v_claimed_ids := array_append(v_claimed_ids, v_row.proposal_id);
  END LOOP;

  -- Also claim legacy proposals matching counterparty_email without an invitation row
  UPDATE public.proposals p
  SET provider_id = v_uid
  WHERE p.provider_id IS NULL
    AND p.client_id IS NOT NULL
    AND p.client_id <> v_uid
    AND p.counterparty_email IS NOT NULL
    AND lower(p.counterparty_email) = v_auth_email;

  RETURN jsonb_build_object(
    'claimed_count', COALESCE(array_length(v_claimed_ids, 1), 0),
    'proposal_ids', to_jsonb(v_claimed_ids),
    'focus_proposal_id', v_focus_id
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. RPC: mark_invitation_email_sent
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_invitation_email_sent(p_invitation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.proposal_invitations
  SET email_sent_at = now()
  WHERE id = p_invitation_id
    AND inviter_id = auth.uid();
END;
$$;

-- Function privileges
REVOKE ALL ON FUNCTION public.create_proposal_invitation(uuid, text, text, text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.claim_pending_proposal_invitations(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_invitation_email_sent(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lookup_invitation_preview(text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.create_proposal_invitation(uuid, text, text, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pending_proposal_invitations(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_invitation_email_sent(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_invitation_preview(text) TO anon, authenticated;
