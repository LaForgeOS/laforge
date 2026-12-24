-- Fifty questions an hour on genxdev.com's question bar, while it is tested.
--
-- Ben, 2026-12-20: "raise limit to 50 per hour during testing". The studio
-- tests the bar from one network, so its own questions share one count.
-- Temporary: bring it back to twenty-five once testing is done. The daily
-- limit for everyone stays at four hundred, and the count is left as it is.

BEGIN;

CREATE OR REPLACE FUNCTION public.site_ask_take(p_visitor text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  each_hour constant int := 50;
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

COMMIT;
