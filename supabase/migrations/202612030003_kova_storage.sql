-- ============================================================================
-- KOVA Supabase Storage Buckets & Policies (003)
-- Buckets: profile-avatars (private, signed URLs), project-deliverables (private)
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'profile-avatars',
    'profile-avatars',
    false,
    5242880,
    ARRAY['image/png', 'image/jpeg', 'image/webp']
  ),
  (
    'project-deliverables',
    'project-deliverables',
    false,
    52428800,
    NULL
  )
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ----------------------------------------------------------------------------
-- profile-avatars access policies
-- Path structure: <user_id>/<filename>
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
    )
  );

DROP POLICY IF EXISTS "avatars_insert_own" ON storage.objects;
CREATE POLICY "avatars_insert_own"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'profile-avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "avatars_update_own" ON storage.objects;
CREATE POLICY "avatars_update_own"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'profile-avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'profile-avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "avatars_delete_own" ON storage.objects;
CREATE POLICY "avatars_delete_own"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'profile-avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- ----------------------------------------------------------------------------
-- project-deliverables access policies
-- Path structure: <agreement_id>/<milestone_id>/<filename>
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "deliverables_bucket_select_participants" ON storage.objects;
CREATE POLICY "deliverables_bucket_select_participants"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'project-deliverables'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND public.is_agreement_participant(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "deliverables_bucket_insert_participants" ON storage.objects;
CREATE POLICY "deliverables_bucket_insert_participants"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'project-deliverables'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND public.is_agreement_participant(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "deliverables_bucket_delete_participants" ON storage.objects;
CREATE POLICY "deliverables_bucket_delete_participants"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'project-deliverables'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND public.is_agreement_participant(((storage.foldername(name))[1])::uuid)
  );
