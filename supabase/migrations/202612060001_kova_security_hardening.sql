-- ============================================================================
-- KOVA Security Hardening Migration (008)
-- Replaces broad participant UPDATE/INSERT grants and RLS policies with:
--   1. Immutable column protection triggers on profiles and notifications
--   2. Strict role-scoped RLS on direct inserts (proposals v1, activity_logs, storage)
--   3. Revocation of direct authenticated mutations on protected ledger/agreement tables
--   4. Atomic SECURITY DEFINER PostgreSQL RPCs enforcing role, turn order, and balances
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Authoritative auth-backed email helper & immutable column triggers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_user_email()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    lower(NULLIF(auth.jwt() ->> 'email', '')),
    (SELECT lower(email) FROM auth.users WHERE id = auth.uid()),
    (SELECT lower(email) FROM public.profiles WHERE id = auth.uid())
  );
$$;

CREATE OR REPLACE FUNCTION public.protect_profile_immutable_columns()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'Unauthorized: profile id cannot be modified.';
    END IF;
    IF NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Unauthorized: profile email is bound to authentication and cannot be modified directly.';
    END IF;
    IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Unauthorized: profile created_at cannot be modified.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_protect_immutable ON public.profiles;
CREATE TRIGGER trg_profiles_protect_immutable
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_immutable_columns();

CREATE OR REPLACE FUNCTION public.protect_notification_immutable_columns()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.category IS DISTINCT FROM OLD.category
       OR NEW.target_path IS DISTINCT FROM OLD.target_path
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Unauthorized: only notification read status can be updated.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notifications_protect_immutable ON public.notifications;
CREATE TRIGGER trg_notifications_protect_immutable
  BEFORE UPDATE ON public.notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_notification_immutable_columns();

-- ----------------------------------------------------------------------------
-- 2. Tighten direct table RLS policies & revoke broad write privileges
-- ----------------------------------------------------------------------------

-- proposals: creator may insert initial pending/draft proposals only;
-- all subsequent status/term transitions must go through locked-down RPCs.
DROP POLICY IF EXISTS "proposals_insert_creator" ON public.proposals;
CREATE POLICY "proposals_insert_creator"
  ON public.proposals FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND status IN ('draft', 'pending_review')
    AND (
      (
        initiated_by = 'client'
        AND client_id = auth.uid()
        AND awaiting_response_from = 'provider'
        AND (
          provider_id IS NULL
          OR EXISTS (
            SELECT 1 FROM public.profiles pr
            WHERE pr.id = provider_id
              AND (
                pr.is_discoverable = true
                OR EXISTS (
                  SELECT 1 FROM public.agreements a
                  WHERE (a.client_id = auth.uid() AND a.provider_id = pr.id)
                     OR (a.provider_id = auth.uid() AND a.client_id = pr.id)
                )
              )
          )
        )
      )
      OR (
        initiated_by = 'provider'
        AND provider_id = auth.uid()
        AND awaiting_response_from = 'client'
      )
    )
    AND (client_id IS NULL OR provider_id IS NULL OR client_id <> provider_id)
  );

DROP POLICY IF EXISTS "proposals_update_participants" ON public.proposals;
REVOKE UPDATE ON public.proposals FROM authenticated;

-- proposal_versions: only creator may insert initial v1 during proposal creation;
-- v2+ counteroffer and decline revisions must go through RPCs.
DROP POLICY IF EXISTS "proposal_versions_insert_participants" ON public.proposal_versions;
DROP POLICY IF EXISTS "proposal_versions_insert_creator_initial" ON public.proposal_versions;
CREATE POLICY "proposal_versions_insert_creator_initial"
  ON public.proposal_versions FOR INSERT
  TO authenticated
  WITH CHECK (
    proposed_by_id = auth.uid()
    AND version_number = 1
    AND EXISTS (
      SELECT 1 FROM public.proposals p
      WHERE p.id = proposal_id
        AND p.created_by = auth.uid()
        AND p.status IN ('draft', 'pending_review')
    )
  );

-- proposal_invitations: all mutations via SECURITY DEFINER RPCs only
DROP POLICY IF EXISTS "proposal_invitations_insert_inviter" ON public.proposal_invitations;
DROP POLICY IF EXISTS "proposal_invitations_update_participants" ON public.proposal_invitations;
REVOKE INSERT, UPDATE, DELETE ON public.proposal_invitations FROM authenticated;

-- agreements & milestones: prevent direct client tampering with escrow, status, ownership, or amounts
DROP POLICY IF EXISTS "agreements_insert_participants" ON public.agreements;
DROP POLICY IF EXISTS "agreements_update_participants" ON public.agreements;
REVOKE INSERT, UPDATE, DELETE ON public.agreements FROM authenticated;

DROP POLICY IF EXISTS "milestones_insert_participants" ON public.milestones;
DROP POLICY IF EXISTS "milestones_update_participants" ON public.milestones;
REVOKE INSERT, UPDATE, DELETE ON public.milestones FROM authenticated;

-- deliverable_submissions & disputes & onchain_records: mutations strictly via RPCs
DROP POLICY IF EXISTS "deliverables_insert_provider" ON public.deliverable_submissions;
REVOKE INSERT, UPDATE, DELETE ON public.deliverable_submissions FROM authenticated;

DROP POLICY IF EXISTS "disputes_insert_participants" ON public.disputes;
DROP POLICY IF EXISTS "disputes_update_participants" ON public.disputes;
REVOKE INSERT, UPDATE, DELETE ON public.disputes FROM authenticated;

DROP POLICY IF EXISTS "onchain_records_insert_participant" ON public.onchain_records;
REVOKE INSERT, UPDATE, DELETE ON public.onchain_records FROM authenticated;

-- activity_logs: enforce actor_id AND participation on referenced proposal/agreement
DROP POLICY IF EXISTS "activity_logs_insert_actor" ON public.activity_logs;
CREATE POLICY "activity_logs_insert_actor"
  ON public.activity_logs FOR INSERT
  TO authenticated
  WITH CHECK (
    actor_id = auth.uid()
    AND (agreement_id IS NULL OR public.is_agreement_participant(agreement_id))
    AND (proposal_id IS NULL OR public.is_proposal_participant(proposal_id))
  );

-- Storage: restrict deliverable file uploads to assigned provider ONLY; prevent deletion of proof objects
DROP POLICY IF EXISTS "deliverables_bucket_insert_participants" ON storage.objects;
DROP POLICY IF EXISTS "deliverables_bucket_insert_provider_only" ON storage.objects;
CREATE POLICY "deliverables_bucket_insert_provider_only"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'project-deliverables'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND EXISTS (
      SELECT 1 FROM public.agreements a
      WHERE a.id = ((storage.foldername(name))[1])::uuid
        AND a.provider_id = auth.uid()
        AND a.status = 'active'
    )
  );

DROP POLICY IF EXISTS "deliverables_bucket_delete_participants" ON storage.objects;

-- ----------------------------------------------------------------------------
-- 3. Secure Proposal Negotiation & Acceptance RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_proposal_counteroffer(
  p_proposal_id uuid,
  p_actor_role text,
  p_target_end_date date,
  p_rationale text,
  p_milestones jsonb,
  p_diffs jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text := public.current_user_email();
  v_prop public.proposals%ROWTYPE;
  v_actor_name text;
  v_is_client boolean := false;
  v_is_provider boolean := false;
  v_next_budget numeric(14, 2) := 0;
  v_next_version integer;
  v_next_responder text;
  v_counterparty_id uuid;
  v_item jsonb;
  v_amt numeric(14, 2);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_actor_role NOT IN ('client', 'provider') THEN
    RAISE EXCEPTION 'Invalid actor role.';
  END IF;

  IF p_milestones IS NULL OR jsonb_typeof(p_milestones) <> 'array' OR jsonb_array_length(p_milestones) = 0 THEN
    RAISE EXCEPTION 'Counteroffer must include at least one valid milestone.';
  END IF;

  SELECT * INTO v_prop
  FROM public.proposals
  WHERE id = p_proposal_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Proposal not found.';
  END IF;

  IF v_prop.status IN ('accepted', 'declined') THEN
    RAISE EXCEPTION 'Cannot counteroffer on a proposal that is already %.', v_prop.status;
  END IF;

  v_is_client := (v_prop.client_id = v_uid) OR (
    v_prop.client_id IS NULL
    AND v_prop.initiated_by = 'provider'
    AND v_email IS NOT NULL
    AND (
      lower(COALESCE(v_prop.counterparty_email, '')) = v_email
      OR EXISTS (
        SELECT 1 FROM public.proposal_invitations pi
        WHERE pi.proposal_id = v_prop.id
          AND pi.status <> 'expired'
          AND pi.expires_at > now()
          AND (pi.recipient_user_id = v_uid OR lower(pi.invitee_email) = v_email)
      )
    )
  );

  v_is_provider := (v_prop.provider_id = v_uid) OR (
    v_prop.provider_id IS NULL
    AND v_prop.initiated_by = 'client'
    AND v_email IS NOT NULL
    AND (
      lower(COALESCE(v_prop.counterparty_email, '')) = v_email
      OR EXISTS (
        SELECT 1 FROM public.proposal_invitations pi
        WHERE pi.proposal_id = v_prop.id
          AND pi.status <> 'expired'
          AND pi.expires_at > now()
          AND (pi.recipient_user_id = v_uid OR lower(pi.invitee_email) = v_email)
      )
    )
  );

  IF NOT v_is_client AND NOT v_is_provider THEN
    RAISE EXCEPTION 'Unauthorized: you are not an authorized party to this proposal.';
  END IF;

  IF p_actor_role = 'client' AND NOT v_is_client THEN
    RAISE EXCEPTION 'Unauthorized: your account is not the client on this proposal.';
  END IF;

  IF p_actor_role = 'provider' AND NOT v_is_provider THEN
    RAISE EXCEPTION 'Unauthorized: your account is not the service provider on this proposal.';
  END IF;

  IF v_prop.awaiting_response_from IS NOT NULL AND v_prop.awaiting_response_from <> p_actor_role THEN
    RAISE EXCEPTION 'Awaiting % response before submitting another counteroffer.', v_prop.awaiting_response_from;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_milestones)
  LOOP
    v_amt := COALESCE((v_item ->> 'amount')::numeric, 0);
    IF v_amt <= 0 THEN
      RAISE EXCEPTION 'Every milestone must have a positive amount.';
    END IF;
    v_next_budget := v_next_budget + v_amt;
  END LOOP;

  SELECT COALESCE(full_name, 'KOVA Member') INTO v_actor_name
  FROM public.profiles
  WHERE id = v_uid;

  SELECT COALESCE(MAX(version_number), 0) + 1 INTO v_next_version
  FROM public.proposal_versions
  WHERE proposal_id = p_proposal_id;

  v_next_responder := CASE WHEN p_actor_role = 'client' THEN 'provider' ELSE 'client' END;

  UPDATE public.proposals
  SET status = 'counteroffered',
      awaiting_response_from = v_next_responder,
      total_budget = v_next_budget,
      target_end_date = p_target_end_date,
      client_id = CASE WHEN client_id IS NULL AND v_is_client AND COALESCE(provider_id, '00000000-0000-0000-0000-000000000000'::uuid) <> v_uid THEN v_uid ELSE client_id END,
      provider_id = CASE WHEN provider_id IS NULL AND v_is_provider AND COALESCE(client_id, '00000000-0000-0000-0000-000000000000'::uuid) <> v_uid THEN v_uid ELSE provider_id END
  WHERE id = p_proposal_id
  RETURNING * INTO v_prop;

  INSERT INTO public.proposal_versions (
    proposal_id,
    version_number,
    proposed_by_id,
    proposed_by_role,
    proposed_by_name,
    rationale,
    total_budget,
    target_end_date,
    milestones_snapshot,
    diffs
  ) VALUES (
    p_proposal_id,
    v_next_version,
    v_uid,
    p_actor_role,
    COALESCE(v_actor_name, 'KOVA Member'),
    COALESCE(NULLIF(trim(p_rationale), ''), format('Structured counteroffer v%s submitted.', v_next_version)),
    v_next_budget,
    p_target_end_date,
    p_milestones,
    COALESCE(p_diffs, '[]'::jsonb)
  );

  v_counterparty_id := CASE
    WHEN v_uid = v_prop.client_id THEN v_prop.provider_id
    ELSE v_prop.client_id
  END;

  IF v_counterparty_id IS NOT NULL AND v_counterparty_id <> v_uid THEN
    INSERT INTO public.notifications (user_id, title, description, category, target_path)
    VALUES (
      v_counterparty_id,
      format('Counteroffer v%s: %s', v_next_version, v_prop.reference_code),
      format('%s proposed revised terms for "%s" ($%s).', COALESCE(v_actor_name, 'Counterparty'), v_prop.title, trim(to_char(v_next_budget, '999,999,990.00'))),
      'proposal',
      format('/proposals/%s', p_proposal_id)
    );
  END IF;

  INSERT INTO public.activity_logs (
    proposal_id, actor_id, recipient_id, actor_name, action, subject, target_path
  ) VALUES (
    p_proposal_id,
    v_uid,
    v_counterparty_id,
    COALESCE(v_actor_name, 'KOVA Member'),
    format('submitted Counteroffer v%s on', v_next_version),
    v_prop.title,
    format('/proposals/%s/history', p_proposal_id)
  );

  RETURN jsonb_build_object(
    'proposal_id', p_proposal_id,
    'version_number', v_next_version,
    'total_budget', v_next_budget
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_proposal_agreement(
  p_proposal_id uuid,
  p_actor_role text DEFAULT NULL,
  p_agreement_code text DEFAULT NULL,
  p_project_code text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text := public.current_user_email();
  v_prop public.proposals%ROWTYPE;
  v_ver public.proposal_versions%ROWTYPE;
  v_actor_name text;
  v_is_client boolean := false;
  v_is_provider boolean := false;
  v_effective_role text;
  v_client_id uuid;
  v_provider_id uuid;
  v_agreement_id uuid;
  v_agr_code text;
  v_prj_code text;
  v_counterparty_id uuid;
  v_ms_item jsonb;
  v_ms_idx integer := 0;
  v_authoritative_total numeric(14, 2);
  v_authoritative_end date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_prop
  FROM public.proposals
  WHERE id = p_proposal_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Proposal not found.';
  END IF;

  IF v_prop.status IN ('accepted', 'declined') THEN
    RAISE EXCEPTION 'Proposal has already been %.', v_prop.status;
  END IF;

  v_is_client := (v_prop.client_id = v_uid) OR (
    v_prop.client_id IS NULL
    AND v_prop.initiated_by = 'provider'
    AND v_email IS NOT NULL
    AND (
      lower(COALESCE(v_prop.counterparty_email, '')) = v_email
      OR EXISTS (
        SELECT 1 FROM public.proposal_invitations pi
        WHERE pi.proposal_id = v_prop.id
          AND pi.status <> 'expired'
          AND pi.expires_at > now()
          AND (pi.recipient_user_id = v_uid OR lower(pi.invitee_email) = v_email)
      )
    )
  );

  v_is_provider := (v_prop.provider_id = v_uid) OR (
    v_prop.provider_id IS NULL
    AND v_prop.initiated_by = 'client'
    AND v_email IS NOT NULL
    AND (
      lower(COALESCE(v_prop.counterparty_email, '')) = v_email
      OR EXISTS (
        SELECT 1 FROM public.proposal_invitations pi
        WHERE pi.proposal_id = v_prop.id
          AND pi.status <> 'expired'
          AND pi.expires_at > now()
          AND (pi.recipient_user_id = v_uid OR lower(pi.invitee_email) = v_email)
      )
    )
  );

  IF NOT v_is_client AND NOT v_is_provider THEN
    RAISE EXCEPTION 'Unauthorized: you are not a party to this proposal.';
  END IF;

  IF p_actor_role IN ('client', 'provider') THEN
    IF (p_actor_role = 'client' AND NOT v_is_client) OR (p_actor_role = 'provider' AND NOT v_is_provider) THEN
      RAISE EXCEPTION 'Unauthorized: selected role does not match your account on this proposal.';
    END IF;
    v_effective_role := p_actor_role;
  ELSE
    v_effective_role := CASE WHEN v_is_client AND NOT v_is_provider THEN 'client' ELSE 'provider' END;
  END IF;

  IF v_prop.awaiting_response_from IS NOT NULL AND v_prop.awaiting_response_from <> v_effective_role THEN
    RAISE EXCEPTION 'Awaiting % response before this proposal can be accepted.', v_prop.awaiting_response_from;
  END IF;

  v_client_id := COALESCE(
    v_prop.client_id,
    CASE WHEN v_prop.provider_id IS NOT NULL AND v_prop.provider_id <> v_uid THEN v_uid ELSE NULL END
  );
  v_provider_id := COALESCE(
    v_prop.provider_id,
    CASE WHEN v_prop.client_id IS NOT NULL AND v_prop.client_id <> v_uid THEN v_uid ELSE NULL END
  );

  IF v_client_id IS NULL OR v_provider_id IS NULL OR v_client_id = v_provider_id THEN
    RAISE EXCEPTION 'Both distinct client and service provider accounts are required before activating an agreement.';
  END IF;

  SELECT * INTO v_ver
  FROM public.proposal_versions
  WHERE proposal_id = p_proposal_id
  ORDER BY version_number DESC
  LIMIT 1;

  v_authoritative_total := COALESCE(v_ver.total_budget, v_prop.total_budget);
  v_authoritative_end := COALESCE(v_ver.target_end_date, v_prop.target_end_date);

  IF v_ver.milestones_snapshot IS NULL
     OR jsonb_typeof(v_ver.milestones_snapshot) <> 'array'
     OR jsonb_array_length(v_ver.milestones_snapshot) = 0 THEN
    RAISE EXCEPTION 'Proposal has no valid milestone schedule.';
  END IF;

  UPDATE public.proposals
  SET status = 'accepted',
      awaiting_response_from = NULL,
      client_id = v_client_id,
      provider_id = v_provider_id
  WHERE id = p_proposal_id;

  UPDATE public.proposal_invitations
  SET status = 'accepted',
      responded_at = now(),
      recipient_user_id = COALESCE(recipient_user_id, v_uid)
  WHERE proposal_id = p_proposal_id
    AND status = 'pending';

  v_agr_code := COALESCE(
    NULLIF(trim(p_agreement_code), ''),
    'KOVA-AGR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6))
  );
  v_prj_code := COALESCE(
    NULLIF(trim(p_project_code), ''),
    'KOVA-PRJ-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6))
  );

  INSERT INTO public.agreements (
    agreement_code,
    project_code,
    proposal_id,
    title,
    category,
    scope_summary,
    client_id,
    provider_id,
    client_name,
    client_org,
    provider_name,
    provider_org,
    status,
    project_status,
    currency,
    total_value,
    escrow_funded,
    escrow_released,
    target_end_date,
    revision_window_days,
    dispute_window_days,
    policy_conditions
  ) VALUES (
    v_agr_code,
    v_prj_code,
    p_proposal_id,
    v_prop.title,
    v_prop.category,
    v_prop.scope_summary,
    v_client_id,
    v_provider_id,
    v_prop.client_name,
    v_prop.client_org,
    v_prop.provider_name,
    v_prop.provider_org,
    'active',
    'active',
    v_prop.currency,
    v_authoritative_total,
    0,
    0,
    v_authoritative_end,
    v_prop.revision_period_days,
    v_prop.dispute_window_days,
    jsonb_build_array(
      'Deliverable proof reference required before client approval',
      format('%s-day revision window upon formal rejection', v_prop.revision_period_days),
      format('%s-day structured dispute window', v_prop.dispute_window_days)
    )
  )
  RETURNING id INTO v_agreement_id;

  FOR v_ms_item IN SELECT * FROM jsonb_array_elements(v_ver.milestones_snapshot)
  LOOP
    v_ms_idx := v_ms_idx + 1;
    INSERT INTO public.milestones (
      agreement_id,
      milestone_index,
      title,
      deliverable_summary,
      acceptance_criteria,
      amount,
      due_date,
      status
    ) VALUES (
      v_agreement_id,
      v_ms_idx,
      COALESCE(NULLIF(trim(v_ms_item ->> 'title'), ''), format('Milestone %s', v_ms_idx)),
      COALESCE(v_ms_item ->> 'deliverableSummary', v_ms_item ->> 'deliverable_summary', ''),
      COALESCE(NULLIF(trim(COALESCE(v_ms_item ->> 'acceptanceCriteria', v_ms_item ->> 'acceptance_criteria', '')), ''), 'Written acceptance sign-off'),
      (v_ms_item ->> 'amount')::numeric(14, 2),
      COALESCE((v_ms_item ->> 'dueDate')::date, (v_ms_item ->> 'due_date')::date, v_authoritative_end),
      CASE WHEN v_ms_idx = 1 THEN 'in_progress' ELSE 'pending' END
    );
  END LOOP;

  SELECT COALESCE(full_name, 'KOVA Member') INTO v_actor_name
  FROM public.profiles
  WHERE id = v_uid;

  v_counterparty_id := CASE WHEN v_uid = v_client_id THEN v_provider_id ELSE v_client_id END;
  IF v_counterparty_id IS NOT NULL AND v_counterparty_id <> v_uid THEN
    INSERT INTO public.notifications (user_id, title, description, category, target_path)
    VALUES (
      v_counterparty_id,
      format('Proposal %s accepted', v_prop.reference_code),
      format('%s accepted "%s". Agreement %s is now active.', COALESCE(v_actor_name, 'Counterparty'), v_prop.title, v_agr_code),
      'proposal',
      format('/projects/%s', v_agreement_id)
    );
  END IF;

  INSERT INTO public.activity_logs (
    agreement_id, proposal_id, actor_id, recipient_id, actor_name, action, subject, target_path
  ) VALUES (
    v_agreement_id,
    p_proposal_id,
    v_uid,
    v_counterparty_id,
    COALESCE(v_actor_name, 'KOVA Member'),
    format('accepted %s and created agreement for', v_prop.reference_code),
    v_prop.title,
    format('/projects/%s', v_agreement_id)
  );

  RETURN jsonb_build_object(
    'agreement_id', v_agreement_id,
    'agreement_code', v_agr_code
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.decline_proposal(
  p_proposal_id uuid,
  p_actor_role text DEFAULT NULL,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text := public.current_user_email();
  v_prop public.proposals%ROWTYPE;
  v_ver public.proposal_versions%ROWTYPE;
  v_actor_name text;
  v_is_client boolean := false;
  v_is_provider boolean := false;
  v_effective_role text;
  v_next_version integer;
  v_counterparty_id uuid;
  v_reason_text text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_prop
  FROM public.proposals
  WHERE id = p_proposal_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Proposal not found.';
  END IF;

  IF v_prop.status IN ('accepted', 'declined') THEN
    RAISE EXCEPTION 'Proposal has already been %.', v_prop.status;
  END IF;

  v_is_client := (v_prop.client_id = v_uid) OR (
    v_prop.client_id IS NULL
    AND v_prop.initiated_by = 'provider'
    AND v_email IS NOT NULL
    AND (
      lower(COALESCE(v_prop.counterparty_email, '')) = v_email
      OR EXISTS (
        SELECT 1 FROM public.proposal_invitations pi
        WHERE pi.proposal_id = v_prop.id
          AND pi.status <> 'expired'
          AND pi.expires_at > now()
          AND (pi.recipient_user_id = v_uid OR lower(pi.invitee_email) = v_email)
      )
    )
  );

  v_is_provider := (v_prop.provider_id = v_uid) OR (
    v_prop.provider_id IS NULL
    AND v_prop.initiated_by = 'client'
    AND v_email IS NOT NULL
    AND (
      lower(COALESCE(v_prop.counterparty_email, '')) = v_email
      OR EXISTS (
        SELECT 1 FROM public.proposal_invitations pi
        WHERE pi.proposal_id = v_prop.id
          AND pi.status <> 'expired'
          AND pi.expires_at > now()
          AND (pi.recipient_user_id = v_uid OR lower(pi.invitee_email) = v_email)
      )
    )
  );

  IF NOT v_is_client AND NOT v_is_provider THEN
    RAISE EXCEPTION 'Unauthorized: you are not a party to this proposal.';
  END IF;

  v_effective_role := CASE
    WHEN p_actor_role = 'client' AND v_is_client THEN 'client'
    WHEN p_actor_role = 'provider' AND v_is_provider THEN 'provider'
    WHEN v_is_client AND NOT v_is_provider THEN 'client'
    ELSE 'provider'
  END;

  UPDATE public.proposals
  SET status = 'declined',
      awaiting_response_from = NULL
  WHERE id = p_proposal_id;

  UPDATE public.proposal_invitations
  SET status = 'declined',
      responded_at = now(),
      recipient_user_id = COALESCE(recipient_user_id, v_uid)
  WHERE proposal_id = p_proposal_id
    AND status = 'pending';

  SELECT * INTO v_ver
  FROM public.proposal_versions
  WHERE proposal_id = p_proposal_id
  ORDER BY version_number DESC
  LIMIT 1;

  SELECT COALESCE(MAX(version_number), 0) + 1 INTO v_next_version
  FROM public.proposal_versions
  WHERE proposal_id = p_proposal_id;

  SELECT COALESCE(full_name, 'KOVA Member') INTO v_actor_name
  FROM public.profiles
  WHERE id = v_uid;

  v_reason_text := COALESCE(NULLIF(trim(p_reason), ''), 'Terms not accepted.');

  INSERT INTO public.proposal_versions (
    proposal_id,
    version_number,
    proposed_by_id,
    proposed_by_role,
    proposed_by_name,
    rationale,
    total_budget,
    target_end_date,
    milestones_snapshot,
    diffs
  ) VALUES (
    p_proposal_id,
    v_next_version,
    v_uid,
    v_effective_role,
    COALESCE(v_actor_name, 'KOVA Member'),
    format('Proposal declined: %s', v_reason_text),
    COALESCE(v_ver.total_budget, v_prop.total_budget),
    COALESCE(v_ver.target_end_date, v_prop.target_end_date),
    COALESCE(v_ver.milestones_snapshot, '[]'::jsonb),
    '[]'::jsonb
  );

  v_counterparty_id := CASE WHEN v_uid = v_prop.client_id THEN v_prop.provider_id ELSE v_prop.client_id END;
  IF v_counterparty_id IS NOT NULL AND v_counterparty_id <> v_uid THEN
    INSERT INTO public.notifications (user_id, title, description, category, target_path)
    VALUES (
      v_counterparty_id,
      format('Proposal %s declined', v_prop.reference_code),
      format('%s declined "%s": %s', COALESCE(v_actor_name, 'Counterparty'), v_prop.title, v_reason_text),
      'proposal',
      format('/proposals/%s', p_proposal_id)
    );
  END IF;

  RETURN jsonb_build_object('proposal_id', p_proposal_id, 'status', 'declined');
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Secure Milestone, Deliverable, Dispute, and On-Chain Sync RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_milestone_deliverable(
  p_agreement_id uuid,
  p_milestone_id uuid,
  p_artifact_reference text,
  p_storage_object_path text DEFAULT NULL,
  p_summary_notes text DEFAULT '',
  p_verification_hash text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_agr public.agreements%ROWTYPE;
  v_ms public.milestones%ROWTYPE;
  v_actor_name text;
  v_clean_ref text := trim(COALESCE(p_artifact_reference, ''));
  v_clean_path text := NULLIF(trim(COALESCE(p_storage_object_path, '')), '');
  v_sub_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_agr FROM public.agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agreement not found.';
  END IF;

  IF v_agr.provider_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Unauthorized: only the assigned service provider can submit deliverables.';
  END IF;

  IF v_agr.status <> 'active' THEN
    RAISE EXCEPTION 'Deliverables cannot be submitted when agreement status is "%".', v_agr.status;
  END IF;

  SELECT * INTO v_ms
  FROM public.milestones
  WHERE id = p_milestone_id AND agreement_id = p_agreement_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Milestone not found for this agreement.';
  END IF;

  IF v_ms.status NOT IN ('pending', 'in_progress', 'revision_requested') THEN
    RAISE EXCEPTION 'Deliverables cannot be submitted when milestone status is "%".', v_ms.status;
  END IF;

  IF v_clean_ref = '' AND v_clean_path IS NULL THEN
    RAISE EXCEPTION 'Provide an artifact reference URL/tag or upload a deliverable file.';
  END IF;

  IF v_clean_path IS NOT NULL THEN
    IF v_clean_path LIKE '%..%' OR v_clean_path NOT LIKE (p_agreement_id::text || '/' || p_milestone_id::text || '/%') THEN
      RAISE EXCEPTION 'Invalid deliverable storage path.';
    END IF;
  END IF;

  SELECT COALESCE(full_name, 'Service Provider') INTO v_actor_name
  FROM public.profiles WHERE id = v_uid;

  INSERT INTO public.deliverable_submissions (
    milestone_id,
    agreement_id,
    submitted_by,
    submitted_by_name,
    artifact_reference,
    storage_object_path,
    summary_notes,
    verification_hash
  ) VALUES (
    p_milestone_id,
    p_agreement_id,
    v_uid,
    COALESCE(v_actor_name, 'Service Provider'),
    CASE WHEN v_clean_ref <> '' THEN v_clean_ref ELSE 'storage://' || v_clean_path END,
    v_clean_path,
    trim(COALESCE(p_summary_notes, '')),
    COALESCE(NULLIF(trim(p_verification_hash), ''), 'sha256:pending')
  )
  RETURNING id INTO v_sub_id;

  UPDATE public.milestones
  SET status = 'submitted',
      revision_note = NULL
  WHERE id = p_milestone_id;

  INSERT INTO public.activity_logs (
    agreement_id, actor_id, recipient_id, actor_name, action, subject, target_path
  ) VALUES (
    p_agreement_id,
    v_uid,
    v_agr.client_id,
    COALESCE(v_actor_name, 'Service Provider'),
    format('submitted Proof of Delivery (%s) for', v_ms.title),
    v_agr.title,
    format('/projects/%s', p_agreement_id)
  );

  IF v_agr.client_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, title, description, category, target_path)
    VALUES (
      v_agr.client_id,
      format('Deliverable submitted: %s', v_ms.title),
      format('%s submitted Proof of Delivery for "%s".', COALESCE(v_actor_name, 'Service Provider'), v_agr.title),
      'milestone',
      format('/projects/%s', p_agreement_id)
    );
  END IF;

  RETURN jsonb_build_object('submission_id', v_sub_id, 'milestone_status', 'submitted');
END;
$$;

CREATE OR REPLACE FUNCTION public.request_milestone_revision(
  p_agreement_id uuid,
  p_milestone_id uuid,
  p_note text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_agr public.agreements%ROWTYPE;
  v_ms public.milestones%ROWTYPE;
  v_clean_note text := trim(COALESCE(p_note, ''));
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_agr FROM public.agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agreement not found.';
  END IF;

  IF v_agr.client_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Unauthorized: only the project client can request revisions.';
  END IF;

  IF v_agr.status <> 'active' THEN
    RAISE EXCEPTION 'Revisions cannot be requested when agreement status is "%".', v_agr.status;
  END IF;

  SELECT * INTO v_ms
  FROM public.milestones
  WHERE id = p_milestone_id AND agreement_id = p_agreement_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Milestone not found.';
  END IF;

  IF v_ms.status <> 'submitted' THEN
    RAISE EXCEPTION 'Revisions can only be requested on submitted milestones.';
  END IF;

  IF char_length(v_clean_note) < 8 THEN
    RAISE EXCEPTION 'Provide revision instructions (at least 8 characters).';
  END IF;

  UPDATE public.milestones
  SET status = 'revision_requested',
      revision_note = v_clean_note
  WHERE id = p_milestone_id;

  IF v_agr.provider_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, title, description, category, target_path)
    VALUES (
      v_agr.provider_id,
      format('Revision requested: %s', v_ms.title),
      v_clean_note,
      'milestone',
      format('/projects/%s', p_agreement_id)
    );
  END IF;

  RETURN jsonb_build_object('milestone_id', p_milestone_id, 'status', 'revision_requested');
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_milestone_release(
  p_agreement_id uuid,
  p_milestone_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_agr public.agreements%ROWTYPE;
  v_ms public.milestones%ROWTYPE;
  v_actor_name text;
  v_remaining numeric(14, 2);
  v_next_ms_id uuid;
  v_new_released numeric(14, 2);
  v_all_released boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_agr FROM public.agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agreement not found.';
  END IF;

  IF v_agr.client_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Unauthorized: only the project client can approve and release milestone payments.';
  END IF;

  IF v_agr.status = 'disputed' OR v_agr.project_status = 'disputed' THEN
    RAISE EXCEPTION 'Payment release blocked while an active dispute exists on this agreement.';
  END IF;

  SELECT * INTO v_ms
  FROM public.milestones
  WHERE id = p_milestone_id AND agreement_id = p_agreement_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Milestone not found for this agreement.';
  END IF;

  IF v_ms.status NOT IN ('submitted', 'approved') THEN
    RAISE EXCEPTION 'Milestone deliverables must be submitted before payment can be released.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.deliverable_submissions ds WHERE ds.milestone_id = p_milestone_id
  ) THEN
    RAISE EXCEPTION 'Cannot release milestone payment without a recorded deliverable submission.';
  END IF;

  v_remaining := GREATEST(0, v_agr.escrow_funded - v_agr.escrow_released);
  IF v_remaining < v_ms.amount THEN
    RAISE EXCEPTION 'Insufficient funded escrow (% remaining for % milestone). Fund escrow before releasing payment.',
      v_remaining, v_ms.amount;
  END IF;

  UPDATE public.milestones
  SET status = 'released',
      released_at = now()
  WHERE id = p_milestone_id;

  SELECT id INTO v_next_ms_id
  FROM public.milestones
  WHERE agreement_id = p_agreement_id
    AND milestone_index > v_ms.milestone_index
    AND status = 'pending'
  ORDER BY milestone_index ASC
  LIMIT 1;

  IF v_next_ms_id IS NOT NULL THEN
    UPDATE public.milestones
    SET status = 'in_progress'
    WHERE id = v_next_ms_id;
  END IF;

  v_new_released := LEAST(v_agr.escrow_funded, v_agr.escrow_released + v_ms.amount);
  SELECT NOT EXISTS (
    SELECT 1 FROM public.milestones
    WHERE agreement_id = p_agreement_id AND status <> 'released'
  ) INTO v_all_released;

  UPDATE public.agreements
  SET escrow_released = v_new_released,
      status = CASE WHEN v_all_released THEN 'fulfilled' ELSE 'active' END,
      project_status = CASE WHEN v_all_released THEN 'completed' ELSE 'active' END
  WHERE id = p_agreement_id;

  SELECT COALESCE(full_name, 'Project Client') INTO v_actor_name
  FROM public.profiles WHERE id = v_uid;

  INSERT INTO public.activity_logs (
    agreement_id, actor_id, recipient_id, actor_name, action, subject, target_path
  ) VALUES (
    p_agreement_id,
    v_uid,
    v_agr.provider_id,
    COALESCE(v_actor_name, 'Project Client'),
    format('approved milestone %s (%s) for', v_ms.milestone_index, v_ms.title),
    v_agr.title,
    format('/projects/%s', p_agreement_id)
  );

  IF v_agr.provider_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, title, description, category, target_path)
    VALUES (
      v_agr.provider_id,
      format('Milestone %s payment released', v_ms.milestone_index),
      format('%s approved "%s" ($%s released).', COALESCE(v_actor_name, 'Client'), v_ms.title, trim(to_char(v_ms.amount, '999,999,990.00'))),
      'escrow',
      format('/projects/%s', p_agreement_id)
    );
  END IF;

  RETURN jsonb_build_object(
    'milestone_id', p_milestone_id,
    'escrow_released', v_new_released,
    'completed', v_all_released
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.open_milestone_dispute(
  p_agreement_id uuid,
  p_milestone_id uuid,
  p_case_number text,
  p_reason_category text,
  p_statement text,
  p_evidence_references text[] DEFAULT '{}'::text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_agr public.agreements%ROWTYPE;
  v_ms public.milestones%ROWTYPE;
  v_actor_role text;
  v_actor_name text;
  v_counterparty_id uuid;
  v_counterparty_label text;
  v_case text;
  v_dsp_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_agr FROM public.agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agreement not found.';
  END IF;

  IF v_agr.client_id IS DISTINCT FROM v_uid AND v_agr.provider_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Unauthorized: only agreement participants can open a dispute.';
  END IF;

  v_actor_role := CASE WHEN v_uid = v_agr.client_id THEN 'client' ELSE 'provider' END;
  v_counterparty_id := CASE WHEN v_actor_role = 'client' THEN v_agr.provider_id ELSE v_agr.client_id END;
  v_counterparty_label := CASE
    WHEN v_actor_role = 'client' THEN format('%s (%s)', v_agr.provider_name, v_agr.provider_org)
    ELSE format('%s (%s)', v_agr.client_name, v_agr.client_org)
  END;

  IF p_reason_category NOT IN ('deliverable_mismatch', 'missed_deadline', 'scope_disagreement', 'approval_stall') THEN
    RAISE EXCEPTION 'Invalid dispute reason category.';
  END IF;

  IF char_length(trim(COALESCE(p_statement, ''))) < 10 THEN
    RAISE EXCEPTION 'Provide a clear factual statement (at least 10 characters).';
  END IF;

  SELECT * INTO v_ms
  FROM public.milestones
  WHERE id = p_milestone_id AND agreement_id = p_agreement_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Milestone not found for this agreement.';
  END IF;

  IF v_ms.status IN ('released', 'disputed') THEN
    RAISE EXCEPTION 'Cannot open a dispute when milestone status is "%".', v_ms.status;
  END IF;

  SELECT COALESCE(full_name, 'KOVA Member') INTO v_actor_name FROM public.profiles WHERE id = v_uid;
  v_case := COALESCE(NULLIF(trim(p_case_number), ''), 'KOVA-DSP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)));

  INSERT INTO public.disputes (
    case_number,
    agreement_id,
    milestone_id,
    opened_by,
    opened_by_role,
    opened_by_name,
    counterparty_name,
    reason_category,
    statement,
    evidence_references,
    contested_amount,
    currency,
    status
  ) VALUES (
    v_case,
    p_agreement_id,
    p_milestone_id,
    v_uid,
    v_actor_role,
    COALESCE(v_actor_name, 'KOVA Member'),
    v_counterparty_label,
    p_reason_category,
    trim(p_statement),
    COALESCE(p_evidence_references, '{}'::text[]),
    v_ms.amount,
    v_agr.currency,
    'open'
  )
  RETURNING id INTO v_dsp_id;

  UPDATE public.milestones SET status = 'disputed' WHERE id = p_milestone_id;
  UPDATE public.agreements SET status = 'disputed', project_status = 'disputed' WHERE id = p_agreement_id;

  IF v_counterparty_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, title, description, category, target_path)
    VALUES (
      v_counterparty_id,
      format('Dispute opened: %s', v_case),
      format('%s opened a dispute on "%s" (%s).', COALESCE(v_actor_name, 'Counterparty'), v_ms.title, v_agr.title),
      'dispute',
      '/disputes'
    );
  END IF;

  RETURN jsonb_build_object('dispute_id', v_dsp_id, 'case_number', v_case);
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_milestone_dispute(
  p_dispute_id uuid,
  p_outcome text,
  p_resolution_summary text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_dsp public.disputes%ROWTYPE;
  v_agr public.agreements%ROWTYPE;
  v_ms public.milestones%ROWTYPE;
  v_payout numeric(14, 2);
  v_available numeric(14, 2);
  v_other_open boolean;
  v_all_settled boolean;
  v_next_released numeric(14, 2);
  v_next_agr_status text;
  v_next_prj_status text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_outcome NOT IN ('resolved_release', 'resolved_refund', 'resolved_split') THEN
    RAISE EXCEPTION 'Invalid dispute resolution outcome.';
  END IF;

  IF char_length(trim(COALESCE(p_resolution_summary, ''))) < 8 THEN
    RAISE EXCEPTION 'Provide a concise resolution summary (at least 8 characters).';
  END IF;

  SELECT * INTO v_dsp FROM public.disputes WHERE id = p_dispute_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dispute not found.';
  END IF;

  IF v_dsp.status NOT IN ('open', 'evidence_review') THEN
    RAISE EXCEPTION 'Dispute % has already been resolved.', v_dsp.case_number;
  END IF;

  SELECT * INTO v_agr FROM public.agreements WHERE id = v_dsp.agreement_id FOR UPDATE;
  SELECT * INTO v_ms FROM public.milestones WHERE id = v_dsp.milestone_id FOR UPDATE;

  IF v_agr.client_id IS DISTINCT FROM v_uid AND v_agr.provider_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Unauthorized: only agreement participants can settle this dispute.';
  END IF;

  IF p_outcome = 'resolved_release' AND v_agr.client_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Unauthorized: only the project client can authorize full payout release on a dispute.';
  END IF;

  IF p_outcome = 'resolved_split' AND v_agr.client_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Unauthorized: split payout release requires client authorization.';
  END IF;

  IF p_outcome = 'resolved_refund'
     AND v_agr.provider_id IS DISTINCT FROM v_uid
     AND EXISTS (SELECT 1 FROM public.deliverable_submissions ds WHERE ds.milestone_id = v_dsp.milestone_id) THEN
    RAISE EXCEPTION 'Unauthorized: client cannot unilaterally refund a submitted deliverable without provider concession or on-chain arbiter settlement.';
  END IF;

  v_payout := CASE
    WHEN p_outcome = 'resolved_split' THEN round(v_dsp.contested_amount / 2.0)
    WHEN p_outcome = 'resolved_release' THEN v_dsp.contested_amount
    ELSE 0
  END;

  v_available := GREATEST(0, v_agr.escrow_funded - v_agr.escrow_released);
  IF v_payout > 0 AND v_available < v_payout THEN
    RAISE EXCEPTION 'Insufficient escrow balance (%) for dispute payout of %.', v_available, v_payout;
  END IF;

  UPDATE public.disputes
  SET status = p_outcome,
      resolution_summary = trim(p_resolution_summary),
      resolved_at = now()
  WHERE id = p_dispute_id;

  UPDATE public.milestones
  SET status = 'released',
      released_at = now()
  WHERE id = v_dsp.milestone_id;

  SELECT EXISTS (
    SELECT 1 FROM public.disputes d
    WHERE d.agreement_id = v_agr.id
      AND d.id <> p_dispute_id
      AND d.status IN ('open', 'evidence_review')
  ) INTO v_other_open;

  SELECT NOT EXISTS (
    SELECT 1 FROM public.milestones m
    WHERE m.agreement_id = v_agr.id AND m.status <> 'released'
  ) INTO v_all_settled;

  v_next_released := v_agr.escrow_released + v_payout;
  v_next_agr_status := CASE
    WHEN v_other_open THEN 'disputed'
    WHEN p_outcome = 'resolved_refund' AND v_next_released = 0 AND v_all_settled THEN 'terminated'
    WHEN v_all_settled THEN 'fulfilled'
    ELSE 'active'
  END;
  v_next_prj_status := CASE
    WHEN v_other_open THEN 'disputed'
    WHEN v_all_settled AND v_next_agr_status = 'fulfilled' THEN 'completed'
    ELSE 'active'
  END;

  UPDATE public.agreements
  SET escrow_released = v_next_released,
      status = v_next_agr_status,
      project_status = v_next_prj_status
  WHERE id = v_agr.id;

  RETURN jsonb_build_object(
    'dispute_id', p_dispute_id,
    'outcome', p_outcome,
    'escrow_released', v_next_released,
    'agreement_status', v_next_agr_status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_onchain_transaction(
  p_agreement_id uuid,
  p_milestone_id uuid DEFAULT NULL,
  p_chain_id integer DEFAULT 1952,
  p_contract_address text DEFAULT '',
  p_tx_hash text DEFAULT '',
  p_action_type text DEFAULT '',
  p_amount_usd numeric DEFAULT 0,
  p_amount_okb text DEFAULT '0',
  p_tapeout_processor text DEFAULT NULL,
  p_tapeout_circuit_id integer DEFAULT NULL,
  p_tapeout_eval_output text DEFAULT NULL,
  p_explorer_url text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_agr public.agreements%ROWTYPE;
  v_ms public.milestones%ROWTYPE;
  v_next_ms_id uuid;
  v_total_released numeric(14, 2);
  v_all_released boolean;
  v_rec_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_tx_hash IS NULL OR p_tx_hash !~ '^0x[0-9a-fA-F]{64}$' THEN
    RAISE EXCEPTION 'Invalid transaction hash.';
  END IF;

  IF p_contract_address IS NULL OR p_contract_address !~ '^0x[0-9a-fA-F]{40}$' THEN
    RAISE EXCEPTION 'Invalid contract address.';
  END IF;

  IF p_chain_id NOT IN (1952, 196) THEN
    RAISE EXCEPTION 'Unsupported X Layer chain ID.';
  END IF;

  IF p_action_type NOT IN (
    'agreement_registered',
    'escrow_funded',
    'deliverable_submitted',
    'deliverable_approved',
    'milestone_released',
    'dispute_opened',
    'dispute_resolved'
  ) THEN
    RAISE EXCEPTION 'Invalid on-chain action type.';
  END IF;

  SELECT * INTO v_agr FROM public.agreements WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agreement not found.';
  END IF;

  IF v_agr.client_id IS DISTINCT FROM v_uid AND v_agr.provider_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Unauthorized: only agreement participants can record on-chain transactions.';
  END IF;

  IF p_action_type IN ('agreement_registered', 'escrow_funded', 'deliverable_approved')
     AND v_agr.client_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Unauthorized: only the project client can record %.', p_action_type;
  END IF;

  IF p_action_type = 'deliverable_submitted' AND v_agr.provider_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Unauthorized: only the service provider can record deliverable_submitted.';
  END IF;

  IF p_milestone_id IS NOT NULL THEN
    SELECT * INTO v_ms
    FROM public.milestones
    WHERE id = p_milestone_id AND agreement_id = p_agreement_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Milestone does not belong to this agreement.';
    END IF;
  END IF;

  IF p_action_type = 'escrow_funded' THEN
    IF v_agr.status NOT IN ('active', 'pending_signature') THEN
      RAISE EXCEPTION 'Cannot fund escrow when agreement status is "%".', v_agr.status;
    END IF;
    IF COALESCE(p_amount_usd, 0) <= 0 OR p_amount_usd > v_agr.total_value THEN
      RAISE EXCEPTION 'Escrow funding amount must be between 0 and total agreement value.';
    END IF;
  END IF;

  IF p_action_type = 'milestone_released' THEN
    IF p_milestone_id IS NULL THEN
      RAISE EXCEPTION 'Milestone ID is required when recording milestone_released.';
    END IF;
    IF v_agr.status = 'disputed' OR v_agr.project_status = 'disputed' OR v_ms.status = 'disputed' THEN
      RAISE EXCEPTION 'Cannot release disputed milestone.';
    END IF;
    IF v_ms.status NOT IN ('submitted', 'approved') THEN
      RAISE EXCEPTION 'Milestone must be submitted or approved before recording payment release.';
    END IF;
    IF COALESCE(lower(p_tapeout_eval_output), '') <> '0x01' THEN
      RAISE EXCEPTION 'TapeOut policy verification output must authorize release (0x01).';
    END IF;
    IF GREATEST(0, v_agr.escrow_funded - v_agr.escrow_released) < v_ms.amount THEN
      RAISE EXCEPTION 'Insufficient funded escrow recorded for this milestone release.';
    END IF;
  END IF;

  INSERT INTO public.onchain_records (
    agreement_id,
    milestone_id,
    recorded_by,
    chain_id,
    contract_address,
    tx_hash,
    action_type,
    amount_usd,
    amount_okb,
    tapeout_processor,
    tapeout_circuit_id,
    tapeout_eval_output,
    explorer_url
  ) VALUES (
    p_agreement_id,
    p_milestone_id,
    v_uid,
    p_chain_id,
    p_contract_address,
    p_tx_hash,
    p_action_type,
    CASE WHEN p_action_type = 'milestone_released' AND p_milestone_id IS NOT NULL THEN v_ms.amount ELSE GREATEST(0, COALESCE(p_amount_usd, 0)) END,
    COALESCE(NULLIF(trim(p_amount_okb), ''), '0'),
    NULLIF(trim(COALESCE(p_tapeout_processor, '')), ''),
    p_tapeout_circuit_id,
    NULLIF(trim(COALESCE(p_tapeout_eval_output, '')), ''),
    COALESCE(NULLIF(trim(p_explorer_url), ''), format('https://www.oklink.com/xlayer-test/tx/%s', p_tx_hash))
  )
  RETURNING id INTO v_rec_id;

  IF p_action_type = 'agreement_registered' AND v_agr.status = 'pending_signature' THEN
    UPDATE public.agreements SET status = 'active' WHERE id = p_agreement_id;
  ELSIF p_action_type = 'escrow_funded' THEN
    UPDATE public.agreements
    SET escrow_funded = GREATEST(escrow_funded, LEAST(total_value, p_amount_usd)),
        project_status = CASE WHEN project_status = 'awaiting_funding' THEN 'active' ELSE project_status END
    WHERE id = p_agreement_id;
  ELSIF p_action_type = 'deliverable_submitted' AND p_milestone_id IS NOT NULL THEN
    IF v_ms.status IN ('pending', 'in_progress', 'revision_requested') THEN
      UPDATE public.milestones SET status = 'submitted', revision_note = NULL WHERE id = p_milestone_id;
    END IF;
  ELSIF p_action_type = 'deliverable_approved' AND p_milestone_id IS NOT NULL THEN
    IF v_ms.status NOT IN ('released', 'disputed') THEN
      UPDATE public.milestones SET status = 'approved' WHERE id = p_milestone_id;
    END IF;
  ELSIF p_action_type = 'milestone_released' AND p_milestone_id IS NOT NULL THEN
    UPDATE public.milestones SET status = 'released', released_at = now() WHERE id = p_milestone_id;

    SELECT id INTO v_next_ms_id
    FROM public.milestones
    WHERE agreement_id = p_agreement_id
      AND milestone_index > v_ms.milestone_index
      AND status = 'pending'
    ORDER BY milestone_index ASC
    LIMIT 1;

    IF v_next_ms_id IS NOT NULL THEN
      UPDATE public.milestones SET status = 'in_progress' WHERE id = v_next_ms_id;
    END IF;

    SELECT
      COALESCE(SUM(CASE WHEN status = 'released' THEN amount ELSE 0 END), 0),
      NOT EXISTS (SELECT 1 FROM public.milestones WHERE agreement_id = p_agreement_id AND status <> 'released')
    INTO v_total_released, v_all_released
    FROM public.milestones
    WHERE agreement_id = p_agreement_id;

    UPDATE public.agreements
    SET escrow_released = LEAST(escrow_funded, v_total_released),
        status = CASE WHEN v_all_released THEN 'fulfilled' ELSE 'active' END,
        project_status = CASE WHEN v_all_released THEN 'completed' ELSE 'active' END
    WHERE id = p_agreement_id;
  END IF;

  INSERT INTO public.activity_logs (
    agreement_id, actor_id, actor_name, action, subject, target_path
  ) VALUES (
    p_agreement_id,
    v_uid,
    'X Layer Signer',
    format('confirmed on-chain %s (%s…) on', replace(p_action_type, '_', ' '), substr(p_tx_hash, 1, 10)),
    format('Chain %s', p_chain_id),
    format('/projects/%s', p_agreement_id)
  );

  RETURN jsonb_build_object('record_id', v_rec_id, 'action_type', p_action_type);
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Strict EXECUTE grants on all security-hardened RPCs
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.submit_proposal_counteroffer(uuid, text, date, text, jsonb, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.accept_proposal_agreement(uuid, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.decline_proposal(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.submit_milestone_deliverable(uuid, uuid, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.request_milestone_revision(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.approve_milestone_release(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.open_milestone_dispute(uuid, uuid, text, text, text, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.resolve_milestone_dispute(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_onchain_transaction(uuid, uuid, integer, text, text, text, numeric, text, text, integer, text, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.submit_proposal_counteroffer(uuid, text, date, text, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_proposal_agreement(uuid, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decline_proposal(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_milestone_deliverable(uuid, uuid, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.request_milestone_revision(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_milestone_release(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.open_milestone_dispute(uuid, uuid, text, text, text, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_milestone_dispute(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_onchain_transaction(uuid, uuid, integer, text, text, text, numeric, text, text, integer, text, text) TO authenticated;
