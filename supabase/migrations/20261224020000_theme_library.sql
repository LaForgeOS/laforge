-- The public library of themes people made.
--
-- A theme sent from the Theme Editor waits here until an admin accepts it.
-- Accepted, it gets a number of its own for good and anyone can read it,
-- signed in or not. Numbers start at 101: 1 to 100 are kept for La Forge's
-- own themes, which are in the app's code. A number is never given twice,
-- even when its theme is taken out.
--
-- `theme` is what was sent last and `live` what the library shows, so a
-- change to an accepted theme waits too while the accepted one stays up.
-- The app reads a theme piece by piece and writes only what it knows
-- (CustomThemes.clean, ThemeCode): what is kept here is data, never markup.
--
-- No one reads or writes the tables directly. Everything goes through the
-- functions below, and an account with two-step sign-in needs its code
-- first, like every table (mfa_required). Deleting an account takes its
-- themes out of the library; copies people added are theirs.

BEGIN;

CREATE TABLE IF NOT EXISTS public.library_themes (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- The theme's id on its maker's device, so sent again it is the same one.
  local_id   text        NOT NULL CHECK (local_id ~ '^my-[a-z0-9-]{3,40}$'),
  theme      jsonb       NOT NULL CHECK (jsonb_typeof(theme) = 'object' AND octet_length(theme::text) <= 200000),
  made_by    text        NOT NULL CHECK (char_length(made_by) BETWEEN 1 AND 40),
  state      text        NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'accepted', 'declined')),
  note       text        NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  no         integer     UNIQUE CHECK (no > 100),
  live       jsonb,
  live_by    text,
  sent_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_at timestamptz,
  UNIQUE (user_id, local_id),
  CHECK (live IS NULL OR (no IS NOT NULL AND live_by IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS library_themes_waiting ON public.library_themes (sent_at) WHERE state = 'waiting';

-- The next number to give: one row.
CREATE TABLE IF NOT EXISTS public.library_theme_number (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  next     integer NOT NULL DEFAULT 101
);
INSERT INTO public.library_theme_number DEFAULT VALUES ON CONFLICT DO NOTHING;

ALTER TABLE public.library_themes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.library_theme_number ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.library_themes, public.library_theme_number FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.library_themes, public.library_theme_number TO service_role;

DROP POLICY IF EXISTS mfa_required ON public.library_themes;
CREATE POLICY mfa_required ON public.library_themes AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.mfa_satisfied())) WITH CHECK ((SELECT public.mfa_satisfied()));
DROP POLICY IF EXISTS mfa_required ON public.library_theme_number;
CREATE POLICY mfa_required ON public.library_theme_number AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.mfa_satisfied())) WITH CHECK ((SELECT public.mfa_satisfied()));

-- ── Reading the library (anyone) ─────────────────────────────────────
-- Newest first, from below a number, twelve at a time. Every word of the
-- search is in the theme's name, words, maker or number.
CREATE OR REPLACE FUNCTION public.library_themes_page(p_query text DEFAULT '', p_before integer DEFAULT NULL)
RETURNS TABLE (no integer, made_by text, theme jsonb)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT t.no, t.live_by, t.live
    FROM public.library_themes t
   WHERE t.live IS NOT NULL
     AND (p_before IS NULL OR t.no < p_before)
     AND NOT EXISTS (
       SELECT 1 FROM regexp_split_to_table(lower(left(coalesce(p_query, ''), 80)), '\s+') AS w
        WHERE w <> ''
          AND position(w IN lower(concat_ws(' ', t.live ->> 'name', t.live ->> 'desc', t.live_by, '#' || t.no))) = 0)
   ORDER BY t.no DESC
   LIMIT 12;
$$;

-- ── The maker's own ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.library_themes_mine()
RETURNS TABLE (local_id text, state text, note text, no integer, made_by text, theme jsonb, live jsonb)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT t.local_id, t.state, t.note, CASE WHEN t.live IS NULL THEN NULL ELSE t.no END, t.made_by, t.theme, t.live
    FROM public.library_themes t
   WHERE t.user_id = auth.uid() AND public.mfa_satisfied()
   ORDER BY t.sent_at DESC;
$$;

-- Sends a theme, or a new version of one. At most 5 wait at a time, and an
-- account has at most 50 here.
CREATE OR REPLACE FUNCTION public.library_theme_share(p_local_id text, p_theme jsonb, p_made_by text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  me     uuid := auth.uid();
  v_by   text := btrim(regexp_replace(coalesce(p_made_by, ''), '[[:cntrl:][:space:]]+', ' ', 'g'));
  v_name text := btrim(coalesce(p_theme ->> 'name', ''));
  v_state text;
BEGIN
  IF me IS NULL OR NOT public.mfa_satisfied() THEN
    RAISE EXCEPTION 'Sign in to share a theme' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF char_length(v_by) NOT BETWEEN 1 AND 40 OR position('@' IN v_by) > 0 THEN
    RAISE EXCEPTION 'Type a name of up to 40 letters, not an email address' USING ERRCODE = 'check_violation';
  END IF;
  IF coalesce(jsonb_typeof(p_theme), '') <> 'object' OR char_length(v_name) NOT BETWEEN 1 AND 40 OR octet_length(p_theme::text) > 200000 THEN
    RAISE EXCEPTION 'That theme could not be shared' USING ERRCODE = 'check_violation';
  END IF;

  -- One at a time for an account, so the limits hold.
  PERFORM pg_advisory_xact_lock(hashtextextended('library_theme_share:' || me::text, 0));
  IF (SELECT count(*) FROM public.library_themes WHERE user_id = me AND state = 'waiting' AND local_id <> p_local_id) >= 5 THEN
    RAISE EXCEPTION 'Five of your themes are waiting. Share more once they are looked at' USING ERRCODE = 'check_violation';
  END IF;
  IF (SELECT count(*) FROM public.library_themes WHERE user_id = me AND local_id <> p_local_id) >= 50 THEN
    RAISE EXCEPTION 'You have shared 50 themes, the most there can be' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.library_themes AS t (user_id, local_id, theme, made_by)
    VALUES (me, p_local_id, p_theme, v_by)
  ON CONFLICT (user_id, local_id) DO UPDATE
    SET theme = EXCLUDED.theme, made_by = EXCLUDED.made_by, sent_at = clock_timestamp(), note = '',
        -- Back to what the library already shows: nothing to look at.
        state = CASE WHEN t.live = EXCLUDED.theme AND t.live_by = EXCLUDED.made_by THEN 'accepted' ELSE 'waiting' END
  RETURNING t.state INTO v_state;
  RETURN v_state;
END;
$$;

-- Takes the maker's own out: what waits, and what the library shows. Its
-- number goes with it.
CREATE OR REPLACE FUNCTION public.library_theme_unshare(p_local_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.mfa_satisfied() THEN
    RAISE EXCEPTION 'Sign in to change what you share' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.library_themes WHERE user_id = auth.uid() AND local_id = p_local_id;
END;
$$;

-- ── Looking at what was sent (admins) ────────────────────────────────
CREATE OR REPLACE FUNCTION public.library_themes_waiting()
RETURNS TABLE (id uuid, no integer, made_by text, theme jsonb, sent_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an admin can look at these' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT t.id, t.no, t.made_by, t.theme, t.sent_at
      FROM public.library_themes t
     WHERE t.state = 'waiting'
     ORDER BY t.sent_at
     LIMIT 24;
END;
$$;

-- Accepts or declines one, as it was when it was looked at (p_sent_at): a
-- version sent since is not decided on unseen. Returns its number.
CREATE OR REPLACE FUNCTION public.library_theme_decide(p_id uuid, p_sent_at timestamptz, p_accept boolean, p_note text DEFAULT '')
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  t public.library_themes;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an admin can accept a theme' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO t FROM public.library_themes WHERE id = p_id AND state = 'waiting' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That theme is not waiting anymore' USING ERRCODE = 'no_data_found';
  END IF;
  IF t.sent_at IS DISTINCT FROM p_sent_at THEN
    RAISE EXCEPTION 'That theme was changed since you opened it. Look at it again' USING ERRCODE = 'serialization_failure';
  END IF;
  IF coalesce(p_accept, false) THEN
    IF t.no IS NULL THEN
      UPDATE public.library_theme_number SET next = next + 1 RETURNING next - 1 INTO t.no;
    END IF;
    UPDATE public.library_themes
       SET state = 'accepted', no = t.no, live = t.theme, live_by = t.made_by, note = '', decided_at = clock_timestamp()
     WHERE id = t.id;
  ELSE
    UPDATE public.library_themes
       SET state = 'declined', note = left(btrim(coalesce(p_note, '')), 300), decided_at = clock_timestamp()
     WHERE id = t.id;
  END IF;
  RETURN t.no;
END;
$$;

-- Takes an accepted one out of the library. Its number stays its own.
CREATE OR REPLACE FUNCTION public.library_theme_remove(p_no integer, p_note text DEFAULT '')
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an admin can take a theme out' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.library_themes
     SET live = NULL, live_by = NULL, state = 'declined', note = left(btrim(coalesce(p_note, '')), 300), decided_at = clock_timestamp()
   WHERE no = p_no AND live IS NOT NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.library_themes_page(text, integer), public.library_themes_mine(),
  public.library_theme_share(text, jsonb, text), public.library_theme_unshare(text), public.library_themes_waiting(),
  public.library_theme_decide(uuid, timestamptz, boolean, text), public.library_theme_remove(integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.library_themes_page(text, integer) TO anon;
GRANT EXECUTE ON FUNCTION public.library_themes_page(text, integer), public.library_themes_mine(),
  public.library_theme_share(text, jsonb, text), public.library_theme_unshare(text), public.library_themes_waiting(),
  public.library_theme_decide(uuid, timestamptz, boolean, text), public.library_theme_remove(integer, text) TO authenticated, service_role;

DO $check$
BEGIN
  ASSERT NOT has_table_privilege('anon', 'public.library_themes', 'SELECT')
     AND NOT has_table_privilege('authenticated', 'public.library_themes', 'SELECT, INSERT, UPDATE, DELETE'),
    'library_themes should be reached only through its functions';
  ASSERT NOT has_function_privilege('anon', 'public.library_theme_decide(uuid, timestamptz, boolean, text)', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.library_theme_share(text, jsonb, text)', 'EXECUTE'),
    'only the library itself is open to people who are not signed in';
END
$check$;

COMMIT;
