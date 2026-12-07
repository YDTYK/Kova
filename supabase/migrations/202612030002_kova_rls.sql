-- ============================================================================
-- KOVA Row-Level Security (RLS) Migration (002)
-- Enforces strict participant-scoped access for clients and service providers
-- ============================================================================

-- Helper functions (SECURITY DEFINER avoids recursive RLS evaluation)
CREATE OR REPLACE FUNCTION public.current_user_email()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT lower(email) FROM public.profiles WHERE id = auth.uid();
$$;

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
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.is_agreement_participant(p_agreement_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.agreements a
    WHERE a.id = p_agreement_id
      AND (a.client_id = auth.uid() OR a.provider_id = auth.uid())
  );
$$;

-- Enable RLS on all tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proposal_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deliverable_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- profiles policies
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- proposals policies
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "proposals_select_participants" ON public.proposals;
CREATE POLICY "proposals_select_participants"
  ON public.proposals FOR SELECT
  TO authenticated
  USING (public.is_proposal_participant(id));

DROP POLICY IF EXISTS "proposals_insert_creator" ON public.proposals;
CREATE POLICY "proposals_insert_creator"
  ON public.proposals FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND (client_id = auth.uid() OR provider_id = auth.uid())
  );

DROP POLICY IF EXISTS "proposals_update_participants" ON public.proposals;
CREATE POLICY "proposals_update_participants"
  ON public.proposals FOR UPDATE
  TO authenticated
  USING (public.is_proposal_participant(id))
  WITH CHECK (public.is_proposal_participant(id));

DROP POLICY IF EXISTS "proposals_delete_creator_draft" ON public.proposals;
CREATE POLICY "proposals_delete_creator_draft"
  ON public.proposals FOR DELETE
  TO authenticated
  USING (created_by = auth.uid() AND status = 'draft');

-- ----------------------------------------------------------------------------
-- proposal_versions policies
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "proposal_versions_select_participants" ON public.proposal_versions;
CREATE POLICY "proposal_versions_select_participants"
  ON public.proposal_versions FOR SELECT
  TO authenticated
  USING (public.is_proposal_participant(proposal_id));

DROP POLICY IF EXISTS "proposal_versions_insert_participants" ON public.proposal_versions;
CREATE POLICY "proposal_versions_insert_participants"
  ON public.proposal_versions FOR INSERT
  TO authenticated
  WITH CHECK (
    proposed_by_id = auth.uid()
    AND public.is_proposal_participant(proposal_id)
  );

-- ----------------------------------------------------------------------------
-- agreements policies
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "agreements_select_participants" ON public.agreements;
CREATE POLICY "agreements_select_participants"
  ON public.agreements FOR SELECT
  TO authenticated
  USING (public.is_agreement_participant(id));

DROP POLICY IF EXISTS "agreements_insert_participants" ON public.agreements;
CREATE POLICY "agreements_insert_participants"
  ON public.agreements FOR INSERT
  TO authenticated
  WITH CHECK (client_id = auth.uid() OR provider_id = auth.uid());

DROP POLICY IF EXISTS "agreements_update_participants" ON public.agreements;
CREATE POLICY "agreements_update_participants"
  ON public.agreements FOR UPDATE
  TO authenticated
  USING (public.is_agreement_participant(id))
  WITH CHECK (public.is_agreement_participant(id));

-- ----------------------------------------------------------------------------
-- milestones policies
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "milestones_select_participants" ON public.milestones;
CREATE POLICY "milestones_select_participants"
  ON public.milestones FOR SELECT
  TO authenticated
  USING (public.is_agreement_participant(agreement_id));

DROP POLICY IF EXISTS "milestones_insert_participants" ON public.milestones;
CREATE POLICY "milestones_insert_participants"
  ON public.milestones FOR INSERT
  TO authenticated
  WITH CHECK (public.is_agreement_participant(agreement_id));

DROP POLICY IF EXISTS "milestones_update_participants" ON public.milestones;
CREATE POLICY "milestones_update_participants"
  ON public.milestones FOR UPDATE
  TO authenticated
  USING (public.is_agreement_participant(agreement_id))
  WITH CHECK (public.is_agreement_participant(agreement_id));

-- ----------------------------------------------------------------------------
-- deliverable_submissions policies
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "deliverables_select_participants" ON public.deliverable_submissions;
CREATE POLICY "deliverables_select_participants"
  ON public.deliverable_submissions FOR SELECT
  TO authenticated
  USING (public.is_agreement_participant(agreement_id));

DROP POLICY IF EXISTS "deliverables_insert_provider" ON public.deliverable_submissions;
CREATE POLICY "deliverables_insert_provider"
  ON public.deliverable_submissions FOR INSERT
  TO authenticated
  WITH CHECK (
    submitted_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.agreements a
      WHERE a.id = agreement_id
        AND (a.provider_id = auth.uid() OR a.client_id = auth.uid())
    )
  );

-- ----------------------------------------------------------------------------
-- disputes policies
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "disputes_select_participants" ON public.disputes;
CREATE POLICY "disputes_select_participants"
  ON public.disputes FOR SELECT
  TO authenticated
  USING (public.is_agreement_participant(agreement_id));

DROP POLICY IF EXISTS "disputes_insert_participants" ON public.disputes;
CREATE POLICY "disputes_insert_participants"
  ON public.disputes FOR INSERT
  TO authenticated
  WITH CHECK (
    opened_by = auth.uid()
    AND public.is_agreement_participant(agreement_id)
  );

DROP POLICY IF EXISTS "disputes_update_participants" ON public.disputes;
CREATE POLICY "disputes_update_participants"
  ON public.disputes FOR UPDATE
  TO authenticated
  USING (public.is_agreement_participant(agreement_id))
  WITH CHECK (public.is_agreement_participant(agreement_id));

-- ----------------------------------------------------------------------------
-- activity_logs policies
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "activity_logs_select_authorized" ON public.activity_logs;
CREATE POLICY "activity_logs_select_authorized"
  ON public.activity_logs FOR SELECT
  TO authenticated
  USING (
    actor_id = auth.uid()
    OR recipient_id = auth.uid()
    OR (agreement_id IS NOT NULL AND public.is_agreement_participant(agreement_id))
    OR (proposal_id IS NOT NULL AND public.is_proposal_participant(proposal_id))
  );

DROP POLICY IF EXISTS "activity_logs_insert_actor" ON public.activity_logs;
CREATE POLICY "activity_logs_insert_actor"
  ON public.activity_logs FOR INSERT
  TO authenticated
  WITH CHECK (actor_id = auth.uid());

-- ----------------------------------------------------------------------------
-- notifications policies
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "notifications_select_own" ON public.notifications;
CREATE POLICY "notifications_select_own"
  ON public.notifications FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "notifications_update_own" ON public.notifications;
CREATE POLICY "notifications_update_own"
  ON public.notifications FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "notifications_insert_self_or_shared_party" ON public.notifications;
CREATE POLICY "notifications_insert_self_or_shared_party"
  ON public.notifications FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.proposals p
      WHERE (p.client_id = auth.uid() AND p.provider_id = user_id)
         OR (p.provider_id = auth.uid() AND p.client_id = user_id)
    )
     OR EXISTS (
      SELECT 1 FROM public.agreements a
      WHERE (a.client_id = auth.uid() AND a.provider_id = user_id)
         OR (a.provider_id = auth.uid() AND a.client_id = user_id)
    )
  );

-- ----------------------------------------------------------------------------
-- Role grants for authenticated users (enforced alongside RLS above)
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.proposals TO authenticated;
GRANT SELECT, INSERT ON public.proposal_versions TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.agreements TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.milestones TO authenticated;
GRANT SELECT, INSERT ON public.deliverable_submissions TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.disputes TO authenticated;
GRANT SELECT, INSERT ON public.activity_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.notifications TO authenticated;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

REVOKE ALL ON FUNCTION public.current_user_email() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_proposal_participant(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_agreement_participant(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.current_user_email() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_proposal_participant(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_agreement_participant(uuid) TO authenticated;
