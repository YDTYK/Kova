-- ============================================================================
-- KOVA Profiles Grants & Proposal Creation RLS Fix (009)
-- Fixes "permission denied for table profiles" (42501) when:
--   1. Authenticated users load/create/update their profile on live Supabase DBs
--      where 004_kova_grants was skipped or schema privileges were reset.
--   2. Proposals RLS policy (proposals_insert_creator) references public.profiles
--      or storage avatars policy checks discoverable providers directly without
--      a SECURITY DEFINER helper.
-- ============================================================================

-- 1. Restore required schema & table privileges for authenticated users
-- (Does NOT re-grant revoked direct mutations on agreements/milestones/disputes/onchain_records/invitations)
GRANT USAGE ON SCHEMA public TO anon, authenticated;

REVOKE ALL ON public.profiles FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;

GRANT SELECT, INSERT, DELETE ON public.proposals TO authenticated;
GRANT SELECT, INSERT ON public.proposal_versions TO authenticated;
GRANT SELECT ON public.proposal_invitations TO authenticated;
GRANT SELECT ON public.agreements TO authenticated;
GRANT SELECT ON public.milestones TO authenticated;
GRANT SELECT ON public.deliverable_submissions TO authenticated;
GRANT SELECT ON public.disputes TO authenticated;
GRANT SELECT ON public.onchain_records TO authenticated;
GRANT SELECT, INSERT ON public.activity_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.notifications TO authenticated;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- 2. Ensure profiles RLS policies exist cleanly for self/counterparty access
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_select_self_or_counterparty" ON public.profiles;
CREATE POLICY "profiles_select_self_or_counterparty"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (
    id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.proposals p
      WHERE (p.client_id = auth.uid() AND p.provider_id = profiles.id)
         OR (p.provider_id = auth.uid() AND p.client_id = profiles.id)
    )
    OR EXISTS (
      SELECT 1 FROM public.agreements a
      WHERE (a.client_id = auth.uid() AND a.provider_id = profiles.id)
         OR (a.provider_id = auth.uid() AND a.client_id = profiles.id)
    )
  );

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own"
  ON public.profiles FOR INSERT
  TO authenticated
  WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- 3. SECURITY DEFINER helpers so RLS policies on proposals & storage never fail
--    due to direct table queries against profiles by the invoking role
CREATE OR REPLACE FUNCTION public.can_propose_to_provider(p_provider_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p_provider_id IS NULL
    OR EXISTS (
      SELECT 1
      FROM public.profiles pr
      WHERE pr.id = p_provider_id
        AND (
          pr.is_discoverable = true
          OR EXISTS (
            SELECT 1
            FROM public.agreements a
            WHERE (a.client_id = auth.uid() AND a.provider_id = pr.id)
               OR (a.provider_id = auth.uid() AND a.client_id = pr.id)
          )
        )
    );
$$;

CREATE OR REPLACE FUNCTION public.is_discoverable_provider(p_provider_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles pr
    WHERE pr.id = p_provider_id
      AND pr.is_discoverable = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_invited_to_proposal(p_proposal_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.proposal_invitations pi
    WHERE pi.proposal_id = p_proposal_id
      AND (
        pi.recipient_user_id = auth.uid()
        OR lower(pi.invitee_email) = public.current_user_email()
      )
  );
$$;

REVOKE ALL ON FUNCTION public.can_propose_to_provider(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_discoverable_provider(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_invited_to_proposal(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_propose_to_provider(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_discoverable_provider(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_invited_to_proposal(uuid) TO authenticated;

-- 4. Fix proposals SELECT & INSERT policies so INSERT ... RETURNING works cleanly
--    (PostgreSQL evaluates FOR SELECT USING policies during INSERT ... RETURNING
--     before the new row is visible to self-table SELECTs inside is_proposal_participant(id))
DROP POLICY IF EXISTS "proposals_select_participants" ON public.proposals;
CREATE POLICY "proposals_select_participants"
  ON public.proposals FOR SELECT
  TO authenticated
  USING (
    client_id = auth.uid()
    OR provider_id = auth.uid()
    OR created_by = auth.uid()
    OR (
      counterparty_email IS NOT NULL
      AND lower(counterparty_email) = public.current_user_email()
    )
    OR public.is_invited_to_proposal(id)
  );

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
        AND public.can_propose_to_provider(provider_id)
      )
      OR (
        initiated_by = 'provider'
        AND provider_id = auth.uid()
        AND awaiting_response_from = 'client'
      )
    )
    AND (client_id IS NULL OR provider_id IS NULL OR client_id <> provider_id)
  );

-- 5. Update avatars_select_authorized policy to use SECURITY DEFINER helper
DROP POLICY IF EXISTS "avatars_select_authorized" ON storage.objects;
CREATE POLICY "avatars_select_authorized"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'profile-avatars'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR EXISTS (
        SELECT 1 FROM public.agreements a
        WHERE (a.client_id = auth.uid() AND a.provider_id::text = (storage.foldername(name))[1])
           OR (a.provider_id = auth.uid() AND a.client_id::text = (storage.foldername(name))[1])
      )
      OR (
        (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
        AND public.is_discoverable_provider(((storage.foldername(name))[1])::uuid)
      )
    )
  );
