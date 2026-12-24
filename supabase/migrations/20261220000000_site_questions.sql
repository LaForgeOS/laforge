-- The question bar on genxdev.com, counted.
--
-- genxdev.com has a bar where a visitor asks about the studio and its
-- products, and La Forge answers (nice-functions site-ask). Nobody signs in,
-- so nothing else bounds what a stranger or a script can spend. Each
-- question is counted here first: twelve an hour for one visitor, four
-- hundred a day for everyone. Past either, site-ask answers nothing and
-- points to the studio's email.
--
-- A row is a time and a visitor, and a visitor is an HMAC of their address
-- under the function's own key: no address, no question. Rows last a day,
-- and each count clears the older ones.
--
-- site_ask_take counts and records in one step, under a lock, so a burst
-- can't slip past a limit between the count and the insert. The edge
-- functions' service role alone runs it or reads the table: RLS on, no
-- policies, no grants.

BEGIN;

CREATE TABLE IF NOT EXISTS public.site_questions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  visitor text NOT NULL CHECK (char_length(visitor) = 43),
  asked_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS site_questions_asked_at ON public.site_questions (asked_at);
CREATE INDEX IF NOT EXISTS site_questions_visitor ON public.site_questions (visitor, asked_at);

ALTER TABLE public.site_questions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_questions FROM anon, authenticated;

-- 'ok' and the question is counted; 'visitor' or 'everyone' when that limit
-- is reached, and nothing is counted.
CREATE OR REPLACE FUNCTION public.site_ask_take(p_visitor text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  each_hour constant int := 12;
  each_day constant int := 400;
BEGIN
  IF p_visitor IS NULL OR char_length(p_visitor) <> 43 THEN
    RAISE EXCEPTION 'site_ask_take: not a visitor';
  END IF;

  -- One count at a time, so two questions can't both take the last place.
  PERFORM pg_advisory_xact_lock(hashtext('site_ask_take'));

  DELETE FROM public.site_questions WHERE asked_at < now() - interval '1 day';

  IF (SELECT count(*) FROM public.site_questions) >= each_day THEN
    RETURN 'everyone';
  END IF;
  IF (SELECT count(*) FROM public.site_questions
       WHERE visitor = p_visitor AND asked_at > now() - interval '1 hour') >= each_hour THEN
    RETURN 'visitor';
  END IF;

  INSERT INTO public.site_questions (visitor) VALUES (p_visitor);
  RETURN 'ok';
END
$$;

REVOKE ALL ON FUNCTION public.site_ask_take(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.site_ask_take(text) TO service_role;

DO $check$
BEGIN
  ASSERT NOT has_table_privilege('anon', 'public.site_questions', 'SELECT'),
    'the count should stay the server''s';
  ASSERT NOT has_table_privilege('authenticated', 'public.site_questions', 'INSERT'),
    'the count should stay the server''s';
  ASSERT NOT has_function_privilege('anon', 'public.site_ask_take(text)', 'EXECUTE'),
    'only the server counts a question';
  ASSERT NOT has_function_privilege('authenticated', 'public.site_ask_take(text)', 'EXECUTE'),
    'only the server counts a question';
END
$check$;

COMMIT;
