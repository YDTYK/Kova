-- ============================================================================
-- KOVA Service Provider Discovery Migration (007)
-- Extends profiles with discovery preferences, rates, portfolio samples,
-- privacy-preserving discovery RPCs (no PII/emails exposed), and avatar RLS.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend public.profiles with discovery & professional showcase fields
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_discoverable boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS availability_status text NOT NULL DEFAULT 'available',
  ADD COLUMN IF NOT EXISTS hourly_rate numeric(10, 2),
  ADD COLUMN IF NOT EXISTS project_rate_min numeric(10, 2),
  ADD COLUMN IF NOT EXISTS rate_currency text NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS portfolio_items jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_availability_status_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_availability_status_check
  CHECK (availability_status IN ('available', 'limited', 'booked', 'unavailable'));

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_hourly_rate_positive;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_hourly_rate_positive
  CHECK (hourly_rate IS NULL OR hourly_rate > 0);

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_project_rate_min_positive;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_project_rate_min_positive
  CHECK (project_rate_min IS NULL OR project_rate_min > 0);

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_rate_currency_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_rate_currency_check
  CHECK (rate_currency IN ('USD', 'USDC'));

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_portfolio_items_array;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_portfolio_items_array
  CHECK (jsonb_typeof(portfolio_items) = 'array');

CREATE INDEX IF NOT EXISTS idx_profiles_discoverable
  ON public.profiles (is_discoverable, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_profiles_specialties_gin
  ON public.profiles USING GIN (specialties);

-- ----------------------------------------------------------------------------
-- 2. Storage Policy: Allow authenticated members to view discoverable avatars
-- ----------------------------------------------------------------------------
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
      OR EXISTS (
        SELECT 1 FROM public.profiles pr
        WHERE pr.id::text = (storage.foldername(name))[1]
          AND pr.is_discoverable = true
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 3. Privacy-Safe RPC: list_discoverable_providers
-- Returns ONLY public professional showcase columns and genuine completed
-- agreement summaries. Never exposes email addresses, wallet addresses, or
-- private account metadata.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_discoverable_providers()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to browse service providers.';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', pr.id,
        'full_name', pr.full_name,
        'organization', pr.organization,
        'title', pr.title,
        'country', pr.country,
        'location', pr.location,
        'timezone', pr.timezone,
        'bio', pr.bio,
        'specialties', to_jsonb(COALESCE(pr.specialties, '{}'::text[])),
        'avatar_path', pr.avatar_path,
        'availability_status', pr.availability_status,
        'hourly_rate', pr.hourly_rate,
        'project_rate_min', pr.project_rate_min,
        'rate_currency', pr.rate_currency,
        'portfolio_items', COALESCE(pr.portfolio_items, '[]'::jsonb),
        'completed_projects_count', COALESCE(stats.completed_count, 0),
        'completed_value_total', COALESCE(stats.completed_value, 0),
        'verified_work_history', COALESCE(stats.history, '[]'::jsonb),
        'created_at', pr.created_at,
        'updated_at', pr.updated_at
      )
      ORDER BY pr.updated_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM public.profiles pr
  LEFT JOIN LATERAL (
    SELECT
      COUNT(*)::integer AS completed_count,
      COALESCE(SUM(a.total_value), 0)::numeric AS completed_value,
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', a.id,
            'agreement_code', a.agreement_code,
            'title', a.title,
            'category', a.category,
            'effective_date', a.effective_date,
            'target_end_date', a.target_end_date,
            'milestone_count', COALESCE((SELECT COUNT(*) FROM public.milestones m WHERE m.agreement_id = a.id), 0)
          )
          ORDER BY a.target_end_date DESC
        ),
        '[]'::jsonb
      ) AS history
    FROM public.agreements a
    WHERE a.provider_id = pr.id
      AND (a.status = 'fulfilled' OR a.project_status = 'completed')
  ) stats ON true
  WHERE pr.is_discoverable = true;

  RETURN v_result;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Privacy-Safe RPC: get_discoverable_provider_profile
-- Returns a single discoverable provider (or caller's own profile preview)
-- without exposing private PII such as email or auth metadata.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_discoverable_provider_profile(p_provider_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_provider jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to inspect a service provider profile.';
  END IF;

  IF p_provider_id IS NULL THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT jsonb_build_object(
    'id', pr.id,
    'full_name', pr.full_name,
    'organization', pr.organization,
    'title', pr.title,
    'country', pr.country,
    'location', pr.location,
    'timezone', pr.timezone,
    'bio', pr.bio,
    'specialties', to_jsonb(COALESCE(pr.specialties, '{}'::text[])),
    'avatar_path', pr.avatar_path,
    'availability_status', pr.availability_status,
    'hourly_rate', pr.hourly_rate,
    'project_rate_min', pr.project_rate_min,
    'rate_currency', pr.rate_currency,
    'portfolio_items', COALESCE(pr.portfolio_items, '[]'::jsonb),
    'completed_projects_count', COALESCE(stats.completed_count, 0),
    'completed_value_total', COALESCE(stats.completed_value, 0),
    'verified_work_history', COALESCE(stats.history, '[]'::jsonb),
    'created_at', pr.created_at,
    'updated_at', pr.updated_at
  )
  INTO v_provider
  FROM public.profiles pr
  LEFT JOIN LATERAL (
    SELECT
      COUNT(*)::integer AS completed_count,
      COALESCE(SUM(a.total_value), 0)::numeric AS completed_value,
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', a.id,
            'agreement_code', a.agreement_code,
            'title', a.title,
            'category', a.category,
            'effective_date', a.effective_date,
            'target_end_date', a.target_end_date,
            'milestone_count', COALESCE((SELECT COUNT(*) FROM public.milestones m WHERE m.agreement_id = a.id), 0)
          )
          ORDER BY a.target_end_date DESC
        ),
        '[]'::jsonb
      ) AS history
    FROM public.agreements a
    WHERE a.provider_id = pr.id
      AND (a.status = 'fulfilled' OR a.project_status = 'completed')
  ) stats ON true
  WHERE pr.id = p_provider_id
    AND (pr.is_discoverable = true OR pr.id = v_uid)
  LIMIT 1;

  IF v_provider IS NULL THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  RETURN jsonb_build_object('found', true, 'provider', v_provider);
END;
$$;

REVOKE ALL ON FUNCTION public.list_discoverable_providers() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_discoverable_provider_profile(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.list_discoverable_providers() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_discoverable_provider_profile(uuid) TO authenticated;
