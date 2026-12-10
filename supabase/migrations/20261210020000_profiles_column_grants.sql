-- Limit what a signed-in user can write on their own profile row.
-- (From nicespaceship/nice#927, moved here: migrations are applied from
-- this repository now.)
--
-- profiles carried Supabase's default table-wide INSERT and UPDATE grants,
-- so RLS ("auth.uid() = id") was the only gate and a user could set their
-- own plan, xp, achievements or stripe_customer_id. Nothing reads plan or
-- stripe_customer_id for billing (that is `subscriptions` and the credit_*
-- tables), and the guard_profile_is_admin trigger already blocks is_admin,
-- so this is defense in depth rather than a live hole.
--
-- A column-level REVOKE does nothing while a table-level grant stands, so
-- revoke the table privileges and grant back only the columns the apps
-- write: push_subscription (Notify), the training_consent* trio
-- (ConsentPrompt), model_intel (NICE's ModelIntel), plus display_name,
-- avatar_url and updated_at for profile edits. Each is granted only if it
-- is there, so a column dropped later can't stop this from applying.
--
-- No INSERT for clients: rows are created by the SECURITY DEFINER trigger
-- on_auth_user_created_profile. Edge functions use service_role, and the
-- database functions that write profiles are SECURITY DEFINER: neither is
-- affected. SELECT is untouched, so update().select() still returns the row.

REVOKE INSERT, UPDATE ON public.profiles FROM anon, authenticated;

DO $grant$
DECLARE
  cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY column_name) INTO cols
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'profiles'
    AND column_name IN ('display_name', 'avatar_url', 'model_intel', 'push_subscription',
                        'training_consent', 'training_consent_at', 'training_consent_version', 'updated_at');
  IF cols IS NOT NULL THEN
    EXECUTE format('GRANT UPDATE (%s) ON public.profiles TO authenticated', cols);
  END IF;
END
$grant$;
