-- ============================================================================
-- KOVA PostgreSQL Schema Migration (001)
-- Tables: profiles, proposals, proposal_versions, agreements, milestones,
--         deliverable_submissions, disputes, activity_logs, notifications
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Shared updated_at trigger function
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. profiles
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) >= 1),
  organization text NOT NULL DEFAULT '',
  title text NOT NULL DEFAULT '',
  email text NOT NULL UNIQUE,
  location text NOT NULL DEFAULT '',
  timezone text NOT NULL DEFAULT 'UTC',
  default_role text NOT NULL DEFAULT 'client' CHECK (default_role IN ('client', 'provider')),
  bio text NOT NULL DEFAULT '',
  specialties text[] NOT NULL DEFAULT '{}',
  avatar_path text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles (lower(email));

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Automatically provision a profile row on Supabase Auth user signup (email or Google OAuth)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  meta_name text;
  meta_role text;
BEGIN
  meta_name := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(trim(NEW.raw_user_meta_data ->> 'name'), ''),
    split_part(COALESCE(NEW.email, 'KOVA User'), '@', 1)
  );
  meta_role := CASE
    WHEN NEW.raw_user_meta_data ->> 'default_role' IN ('client', 'provider')
      THEN NEW.raw_user_meta_data ->> 'default_role'
    ELSE 'client'
  END;

  INSERT INTO public.profiles (id, full_name, email, default_role)
  VALUES (NEW.id, meta_name, COALESCE(NEW.email, NEW.id::text || '@unknown.local'), meta_role)
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        full_name = COALESCE(NULLIF(public.profiles.full_name, ''), EXCLUDED.full_name);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 2. proposals
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_code text NOT NULL UNIQUE,
  title text NOT NULL CHECK (char_length(trim(title)) >= 2),
  category text NOT NULL,
  scope_summary text NOT NULL CHECK (char_length(trim(scope_summary)) >= 10),
  client_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  provider_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  counterparty_email text,
  client_name text NOT NULL,
  client_org text NOT NULL DEFAULT '',
  provider_name text NOT NULL,
  provider_org text NOT NULL DEFAULT '',
  initiated_by text NOT NULL CHECK (initiated_by IN ('client', 'provider')),
  awaiting_response_from text CHECK (
    awaiting_response_from IN ('client', 'provider') OR awaiting_response_from IS NULL
  ),
  status text NOT NULL DEFAULT 'pending_review' CHECK (
    status IN ('draft', 'pending_review', 'counteroffered', 'accepted', 'declined')
  ),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD', 'USDC')),
  total_budget numeric(14, 2) NOT NULL CHECK (total_budget > 0),
  target_end_date date NOT NULL,
  revision_period_days integer NOT NULL DEFAULT 5 CHECK (revision_period_days BETWEEN 1 AND 60),
  dispute_window_days integer NOT NULL DEFAULT 7 CHECK (dispute_window_days BETWEEN 1 AND 60),
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT proposals_at_least_one_party CHECK (client_id IS NOT NULL OR provider_id IS NOT NULL),
  CONSTRAINT proposals_distinct_parties CHECK (
    client_id IS NULL OR provider_id IS NULL OR client_id <> provider_id
  )
);

CREATE INDEX IF NOT EXISTS idx_proposals_client_id ON public.proposals (client_id);
CREATE INDEX IF NOT EXISTS idx_proposals_provider_id ON public.proposals (provider_id);
CREATE INDEX IF NOT EXISTS idx_proposals_counterparty_email ON public.proposals (lower(counterparty_email));
CREATE INDEX IF NOT EXISTS idx_proposals_status ON public.proposals (status);
CREATE INDEX IF NOT EXISTS idx_proposals_updated_at ON public.proposals (updated_at DESC);

DROP TRIGGER IF EXISTS trg_proposals_updated_at ON public.proposals;
CREATE TRIGGER trg_proposals_updated_at
  BEFORE UPDATE ON public.proposals
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. proposal_versions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.proposal_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id uuid NOT NULL REFERENCES public.proposals(id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number >= 1),
  proposed_by_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  proposed_by_role text NOT NULL CHECK (proposed_by_role IN ('client', 'provider')),
  proposed_by_name text NOT NULL,
  rationale text NOT NULL,
  total_budget numeric(14, 2) NOT NULL CHECK (total_budget > 0),
  target_end_date date NOT NULL,
  milestones_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  diffs jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (proposal_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_proposal_versions_proposal_id
  ON public.proposal_versions (proposal_id, version_number);

-- ----------------------------------------------------------------------------
-- 4. agreements
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_code text NOT NULL UNIQUE,
  project_code text NOT NULL UNIQUE,
  proposal_id uuid UNIQUE REFERENCES public.proposals(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (char_length(trim(title)) >= 2),
  category text NOT NULL,
  scope_summary text NOT NULL,
  client_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  provider_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  client_name text NOT NULL,
  client_org text NOT NULL DEFAULT '',
  provider_name text NOT NULL,
  provider_org text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (
    status IN ('pending_signature', 'active', 'fulfilled', 'disputed', 'terminated')
  ),
  project_status text NOT NULL DEFAULT 'active' CHECK (
    project_status IN ('active', 'awaiting_funding', 'completed', 'disputed')
  ),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD', 'USDC')),
  total_value numeric(14, 2) NOT NULL CHECK (total_value > 0),
  escrow_funded numeric(14, 2) NOT NULL DEFAULT 0 CHECK (escrow_funded >= 0),
  escrow_released numeric(14, 2) NOT NULL DEFAULT 0 CHECK (escrow_released >= 0),
  effective_date date NOT NULL DEFAULT CURRENT_DATE,
  target_end_date date NOT NULL,
  revision_window_days integer NOT NULL DEFAULT 5 CHECK (revision_window_days BETWEEN 1 AND 60),
  dispute_window_days integer NOT NULL DEFAULT 7 CHECK (dispute_window_days BETWEEN 1 AND 60),
  policy_conditions jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agreements_escrow_bounds CHECK (escrow_released <= escrow_funded OR escrow_funded = 0),
  CONSTRAINT agreements_at_least_one_party CHECK (client_id IS NOT NULL OR provider_id IS NOT NULL),
  CONSTRAINT agreements_distinct_parties CHECK (
    client_id IS NULL OR provider_id IS NULL OR client_id <> provider_id
  )
);

CREATE INDEX IF NOT EXISTS idx_agreements_client_id ON public.agreements (client_id);
CREATE INDEX IF NOT EXISTS idx_agreements_provider_id ON public.agreements (provider_id);
CREATE INDEX IF NOT EXISTS idx_agreements_status ON public.agreements (status);
CREATE INDEX IF NOT EXISTS idx_agreements_created_at ON public.agreements (created_at DESC);

DROP TRIGGER IF EXISTS trg_agreements_updated_at ON public.agreements;
CREATE TRIGGER trg_agreements_updated_at
  BEFORE UPDATE ON public.agreements
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. milestones
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES public.agreements(id) ON DELETE CASCADE,
  milestone_index integer NOT NULL CHECK (milestone_index >= 1),
  title text NOT NULL CHECK (char_length(trim(title)) >= 1),
  deliverable_summary text NOT NULL,
  acceptance_criteria text NOT NULL DEFAULT 'Written acceptance sign-off',
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  due_date date NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'in_progress', 'submitted', 'revision_requested', 'approved', 'released', 'disputed')
  ),
  revision_note text,
  released_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agreement_id, milestone_index)
);

CREATE INDEX IF NOT EXISTS idx_milestones_agreement_id
  ON public.milestones (agreement_id, milestone_index);
CREATE INDEX IF NOT EXISTS idx_milestones_status ON public.milestones (status);
CREATE INDEX IF NOT EXISTS idx_milestones_due_date ON public.milestones (due_date);

DROP TRIGGER IF EXISTS trg_milestones_updated_at ON public.milestones;
CREATE TRIGGER trg_milestones_updated_at
  BEFORE UPDATE ON public.milestones
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. deliverable_submissions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.deliverable_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  milestone_id uuid NOT NULL REFERENCES public.milestones(id) ON DELETE CASCADE,
  agreement_id uuid NOT NULL REFERENCES public.agreements(id) ON DELETE CASCADE,
  submitted_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  submitted_by_name text NOT NULL,
  artifact_reference text NOT NULL,
  storage_object_path text,
  summary_notes text NOT NULL,
  verification_hash text NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_deliverable_submissions_milestone_id
  ON public.deliverable_submissions (milestone_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_deliverable_submissions_agreement_id
  ON public.deliverable_submissions (agreement_id);

-- ----------------------------------------------------------------------------
-- 7. disputes
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_number text NOT NULL UNIQUE,
  agreement_id uuid NOT NULL REFERENCES public.agreements(id) ON DELETE CASCADE,
  milestone_id uuid NOT NULL REFERENCES public.milestones(id) ON DELETE CASCADE,
  opened_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  opened_by_role text NOT NULL CHECK (opened_by_role IN ('client', 'provider')),
  opened_by_name text NOT NULL,
  counterparty_name text NOT NULL,
  reason_category text NOT NULL CHECK (
    reason_category IN ('deliverable_mismatch', 'missed_deadline', 'scope_disagreement', 'approval_stall')
  ),
  statement text NOT NULL CHECK (char_length(trim(statement)) >= 10),
  evidence_references text[] NOT NULL DEFAULT '{}',
  contested_amount numeric(14, 2) NOT NULL CHECK (contested_amount > 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD', 'USDC')),
  status text NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'evidence_review', 'resolved_release', 'resolved_refund', 'resolved_split')
  ),
  resolution_summary text,
  opened_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_disputes_agreement_id ON public.disputes (agreement_id);
CREATE INDEX IF NOT EXISTS idx_disputes_milestone_id ON public.disputes (milestone_id);
CREATE INDEX IF NOT EXISTS idx_disputes_status ON public.disputes (status);

-- ----------------------------------------------------------------------------
-- 8. activity_logs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid REFERENCES public.agreements(id) ON DELETE CASCADE,
  proposal_id uuid REFERENCES public.proposals(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  recipient_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  actor_name text NOT NULL,
  action text NOT NULL,
  subject text NOT NULL,
  target_path text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_created_at ON public.activity_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_actor_id ON public.activity_logs (actor_id);
CREATE INDEX IF NOT EXISTS idx_activity_logs_agreement_id ON public.activity_logs (agreement_id);
CREATE INDEX IF NOT EXISTS idx_activity_logs_proposal_id ON public.activity_logs (proposal_id);

-- ----------------------------------------------------------------------------
-- 9. notifications
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text NOT NULL,
  category text NOT NULL CHECK (category IN ('proposal', 'milestone', 'escrow', 'dispute')),
  target_path text NOT NULL,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON public.notifications (user_id, is_read, created_at DESC);
