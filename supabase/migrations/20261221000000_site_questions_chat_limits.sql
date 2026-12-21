-- Room for a conversation on genxdev.com's question bar.
--
-- The bar became a chat, and twelve questions an hour ran out in one sitting
-- (it ran out on the studio itself, testing). A visitor now gets sixty an
-- hour, which a person chatting doesn't reach, and everyone together two
-- thousand a day, which still bounds the bill at about two dollars a day on
-- the model site-ask uses. The count so far is cleared, so nobody starts
-- the new limits already past the old ones.

BEGIN;

CREATE OR REPLACE FUNCTION public.site_ask_take(p_visitor text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  each_hour constant int := 60;
  each_day constant int := 2000;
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

DELETE FROM public.site_questions;

COMMIT;
