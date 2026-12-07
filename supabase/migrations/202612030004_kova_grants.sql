-- ============================================================================
-- KOVA Role Grants Migration (004)
-- Grants schema, table, sequence, and helper function privileges required
-- alongside Row-Level Security policies for authenticated Supabase users.
-- ============================================================================

GRANT USAGE ON SCHEMA public TO anon, authenticated;

-- Revoke broad public/anon table access; authenticated access is gated by RLS
REVOKE ALL ON public.profiles FROM anon;
REVOKE ALL ON public.proposals FROM anon;
REVOKE ALL ON public.proposal_versions FROM anon;
REVOKE ALL ON public.agreements FROM anon;
REVOKE ALL ON public.milestones FROM anon;
REVOKE ALL ON public.deliverable_submissions FROM anon;
REVOKE ALL ON public.disputes FROM anon;
REVOKE ALL ON public.activity_logs FROM anon;
REVOKE ALL ON public.notifications FROM anon;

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
