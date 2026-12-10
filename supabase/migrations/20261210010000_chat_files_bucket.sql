-- The files of synced chats: pictures NICE made, files sent with a
-- message, and a project's images and PDFs, so each shows on every device
-- of the account (FileSync in the app). Only when the account syncs chats.
--
-- One private bucket, chat-files, with a folder per user named by their
-- id: <user id>/<file key>.<n>.json, each a JSON object
-- { kind, name, text | dataUrl }. JSON only, so nothing in it is ever
-- served as a page. A user reads and writes their own folder, after their
-- two-step code when they have one, and holds up to 5,000 files and about
-- 1 GB (the size of a file is known once it is stored, so the last one in
-- may pass it by up to 30 MB). delete-account empties the folder.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('chat-files', 'chat-files', false, 31457280, ARRAY['application/json'])
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Whether the caller's folder has room for another file. SECURITY DEFINER,
-- since a policy on storage.objects can't read storage.objects itself.
CREATE OR REPLACE FUNCTION public.chat_files_room()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(*) < 5000
     AND COALESCE(sum((o.metadata ->> 'size')::bigint), 0) < 1073741824
  FROM storage.objects o
  WHERE o.bucket_id = 'chat-files'
    AND (storage.foldername(o.name))[1] = (SELECT auth.uid())::text;
$$;

REVOKE ALL ON FUNCTION public.chat_files_room() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_files_room() TO authenticated;

DROP POLICY IF EXISTS chat_files_read ON storage.objects;
CREATE POLICY chat_files_read ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'chat-files'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND (SELECT public.mfa_satisfied()));

DROP POLICY IF EXISTS chat_files_add ON storage.objects;
CREATE POLICY chat_files_add ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'chat-files'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND (SELECT public.mfa_satisfied())
    AND (SELECT public.chat_files_room()));

DROP POLICY IF EXISTS chat_files_change ON storage.objects;
CREATE POLICY chat_files_change ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'chat-files'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND (SELECT public.mfa_satisfied()))
  WITH CHECK (bucket_id = 'chat-files'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND (SELECT public.mfa_satisfied()));

DROP POLICY IF EXISTS chat_files_remove ON storage.objects;
CREATE POLICY chat_files_remove ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'chat-files'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND (SELECT public.mfa_satisfied()));
