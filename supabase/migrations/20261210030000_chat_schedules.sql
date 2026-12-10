-- Scheduled chats: a message La Forge sends for the account at set times.
--
-- A schedule is a prompt, a model, the connectors it may read, and when it
-- runs (a cron line in the account's time zone, as the app writes it:
-- every day, weekdays or once a week, at a time). Each time comes due, one
-- run is queued here, and the scheduled-chats function answers it the way
-- a chat would: the model, and the connectors' tools that only read. No one
-- is there to allow a tool that sends, creates, changes or deletes, so
-- those are never offered. The app puts each answer in the schedule's
-- chat.
--
-- What it costs comes from the account's credit, as a chat's reply does
-- (nice-ai), and a schedule stops for the month at its cap
-- (monthly_cap_micros, $1 unless the account sets another). A schedule
-- runs at most once in 55 minutes, an account has at most 20, and runs
-- are kept 90 days.
--
-- Only the account reads and writes its schedules, and reads and deletes
-- its runs; an account with two-step sign-in needs its code first, like
-- every table (mfa_required). Runs are written only by the database and the
-- scheduled-chats function (service_role). "Run now" is
-- run_chat_schedule_now(), which queues one run of the account's own
-- schedule when none is waiting.
--
-- tick_chat_schedules() runs every minute (pg_cron): it queues what is due,
-- ends runs that failed three times, clears old runs, and, when anything
-- is waiting, wakes the function (pg_net) with a secret kept only in the
-- vault, which the function reads through chat_schedules_secret().

BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- ── Schedules ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.chat_schedules (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  title              text        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  prompt             text        NOT NULL CHECK (char_length(prompt) BETWEEN 1 AND 8000),
  model              text        NOT NULL CHECK (char_length(model) BETWEEN 1 AND 80),
  -- Five fields of digits, *, commas, dashes and slashes (cron_matches_now).
  cron               text        NOT NULL CHECK (cron ~ '^[0-9*,/-]+( [0-9*,/-]+){4}$'),
  tz                 text        NOT NULL DEFAULT 'UTC' CHECK (char_length(tz) BETWEEN 1 AND 64),
  connectors         text[]      NOT NULL DEFAULT '{}' CHECK (cardinality(connectors) <= 10),
  monthly_cap_micros bigint      NOT NULL DEFAULT 1000000 CHECK (monthly_cap_micros BETWEEN 0 AND 100000000),
  enabled            boolean     NOT NULL DEFAULT true,
  last_run_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_schedules_user ON public.chat_schedules (user_id);

-- The database's clock; a known time zone; at most 20 an account.
CREATE OR REPLACE FUNCTION public.chat_schedules_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = NEW.tz) THEN
    RAISE EXCEPTION 'chat_schedules: % is not a time zone', NEW.tz USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND (SELECT count(*) FROM public.chat_schedules WHERE user_id = NEW.user_id) >= 20 THEN
    RAISE EXCEPTION 'chat_schedules: an account can have 20 scheduled chats' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS chat_schedules_stamp ON public.chat_schedules;
CREATE TRIGGER chat_schedules_stamp
  BEFORE INSERT OR UPDATE ON public.chat_schedules
  FOR EACH ROW EXECUTE FUNCTION public.chat_schedules_stamp();

ALTER TABLE public.chat_schedules ENABLE ROW LEVEL SECURITY;

-- The account writes what a schedule is; when it last ran is the database's.
REVOKE ALL ON public.chat_schedules FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.chat_schedules TO authenticated;
GRANT INSERT (title, prompt, model, cron, tz, connectors, monthly_cap_micros, enabled) ON public.chat_schedules TO authenticated;
GRANT UPDATE (title, prompt, model, cron, tz, connectors, monthly_cap_micros, enabled) ON public.chat_schedules TO authenticated;
GRANT ALL ON public.chat_schedules TO service_role;

DROP POLICY IF EXISTS chat_schedules_own ON public.chat_schedules;
CREATE POLICY chat_schedules_own ON public.chat_schedules
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS mfa_required ON public.chat_schedules;
CREATE POLICY mfa_required ON public.chat_schedules AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.mfa_satisfied())) WITH CHECK ((SELECT public.mfa_satisfied()));

-- ── Runs ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.chat_schedule_runs (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id uuid        NOT NULL REFERENCES public.chat_schedules(id) ON DELETE CASCADE,
  user_id     uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status      text        NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'error')),
  manual      boolean     NOT NULL DEFAULT false,
  -- The prompt and model as they were when it ran.
  prompt      text        NOT NULL DEFAULT '',
  model       text,
  reply       text        CHECK (reply IS NULL OR char_length(reply) <= 200000),
  error       text        CHECK (error IS NULL OR char_length(error) <= 2000),
  -- The tools it used: [{ "title": "GitHub: search issues", "ok": true }].
  steps       jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (octet_length(steps::text) <= 100000),
  cost_micros bigint      NOT NULL DEFAULT 0 CHECK (cost_micros >= 0),
  tokens_in   integer     NOT NULL DEFAULT 0 CHECK (tokens_in >= 0),
  tokens_out  integer     NOT NULL DEFAULT 0 CHECK (tokens_out >= 0),
  attempts    integer     NOT NULL DEFAULT 0,
  queued_at   timestamptz NOT NULL DEFAULT now(),
  claimed_at  timestamptz,
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS chat_schedule_runs_user_queued ON public.chat_schedule_runs (user_id, queued_at DESC);
CREATE INDEX IF NOT EXISTS chat_schedule_runs_schedule_queued ON public.chat_schedule_runs (schedule_id, queued_at DESC);
CREATE INDEX IF NOT EXISTS chat_schedule_runs_open ON public.chat_schedule_runs (queued_at) WHERE status IN ('queued', 'running');

ALTER TABLE public.chat_schedule_runs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.chat_schedule_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.chat_schedule_runs TO authenticated;
GRANT ALL ON public.chat_schedule_runs TO service_role;

DROP POLICY IF EXISTS chat_schedule_runs_own ON public.chat_schedule_runs;
CREATE POLICY chat_schedule_runs_own ON public.chat_schedule_runs
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS mfa_required ON public.chat_schedule_runs;
CREATE POLICY mfa_required ON public.chat_schedule_runs AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.mfa_satisfied())) WITH CHECK ((SELECT public.mfa_satisfied()));

-- ── The function's secret, kept only in the vault ────────────────────
DO $secret$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'chat_schedules_secret') THEN
    PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'chat_schedules_secret',
      'Bearer secret tick_chat_schedules sends to the scheduled-chats function');
  END IF;
END
$secret$;

CREATE OR REPLACE FUNCTION public.chat_schedules_secret()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'chat_schedules_secret' LIMIT 1;
$$;

REVOKE EXECUTE ON FUNCTION public.chat_schedules_secret() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.chat_schedules_secret() TO service_role;

-- ── Waking the function ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.chat_schedules_wake()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_secret text := public.chat_schedules_secret();
BEGIN
  IF v_secret IS NULL THEN
    RAISE NOTICE 'chat_schedules_wake: chat_schedules_secret missing from the vault';
    RETURN NULL;
  END IF;
  RETURN net.http_post(
    url     := 'https://zacllshbgmnwsmliteqx.supabase.co/functions/v1/scheduled-chats',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'),
    body    := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.chat_schedules_wake() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.chat_schedules_wake() TO service_role;

-- ── Claiming runs (the function) ─────────────────────────────────────
-- Queued runs, and runs a function started more than 3 minutes ago and
-- didn't finish, three tries each.
CREATE OR REPLACE FUNCTION public.claim_chat_schedule_runs(p_limit integer DEFAULT 3)
RETURNS SETOF public.chat_schedule_runs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.chat_schedule_runs r
     SET status = 'running', attempts = r.attempts + 1, claimed_at = clock_timestamp()
   WHERE r.id IN (
     SELECT q.id FROM public.chat_schedule_runs q
      WHERE q.attempts < 3
        AND (q.status = 'queued' OR (q.status = 'running' AND q.claimed_at < clock_timestamp() - interval '3 minutes'))
      ORDER BY q.queued_at
      LIMIT greatest(1, least(coalesce(p_limit, 3), 10))
      FOR UPDATE SKIP LOCKED)
  RETURNING r.*;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_chat_schedule_runs(integer) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.claim_chat_schedule_runs(integer) TO service_role;

-- ── Every minute ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.tick_chat_schedules()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s record;
  queued integer := 0;
  now_utc timestamptz := clock_timestamp();
BEGIN
  FOR s IN
    SELECT id, user_id, prompt, model, cron, tz, last_run_at
      FROM public.chat_schedules
     WHERE enabled
       AND (last_run_at IS NULL OR last_run_at < now_utc - interval '55 minutes')
     FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      IF NOT public.cron_matches_now(s.cron, s.tz, now_utc) THEN CONTINUE; END IF;
      -- One waiting at a time: a run still open isn't joined by another.
      IF EXISTS (SELECT 1 FROM public.chat_schedule_runs WHERE schedule_id = s.id AND status IN ('queued', 'running')) THEN CONTINUE; END IF;
      INSERT INTO public.chat_schedule_runs (schedule_id, user_id, prompt, model)
        VALUES (s.id, s.user_id, s.prompt, s.model);
      UPDATE public.chat_schedules SET last_run_at = now_utc WHERE id = s.id;
      queued := queued + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'tick_chat_schedules: schedule % skipped: %', s.id, SQLERRM;
    END;
  END LOOP;

  UPDATE public.chat_schedule_runs
     SET status = 'error', error = 'It stopped before it finished, three times.', finished_at = now_utc
   WHERE status = 'running' AND attempts >= 3 AND claimed_at < now_utc - interval '3 minutes';

  DELETE FROM public.chat_schedule_runs WHERE queued_at < now_utc - interval '90 days';

  IF EXISTS (
    SELECT 1 FROM public.chat_schedule_runs
     WHERE attempts < 3
       AND (status = 'queued' OR (status = 'running' AND claimed_at < now_utc - interval '3 minutes'))
  ) THEN
    PERFORM public.chat_schedules_wake();
  END IF;
  RETURN queued;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.tick_chat_schedules() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.tick_chat_schedules() TO service_role;

-- ── Run now (the app) ────────────────────────────────────────────────
-- Queues one run of the caller's own schedule, unless one is waiting, and
-- wakes the function. Returns the run's id.
CREATE OR REPLACE FUNCTION public.run_chat_schedule_now(p_schedule_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s record;
  run_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.mfa_satisfied() THEN
    RAISE EXCEPTION 'Sign in to run a scheduled chat' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT id, user_id, prompt, model INTO s
    FROM public.chat_schedules
   WHERE id = p_schedule_id AND user_id = auth.uid()
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That scheduled chat is gone' USING ERRCODE = 'no_data_found';
  END IF;
  IF EXISTS (SELECT 1 FROM public.chat_schedule_runs WHERE schedule_id = s.id AND status IN ('queued', 'running')) THEN
    RAISE EXCEPTION 'It is already running' USING ERRCODE = 'unique_violation';
  END IF;
  INSERT INTO public.chat_schedule_runs (schedule_id, user_id, prompt, model, manual)
    VALUES (s.id, s.user_id, s.prompt, s.model, true)
    RETURNING id INTO run_id;
  PERFORM public.chat_schedules_wake();
  RETURN run_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.run_chat_schedule_now(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.run_chat_schedule_now(uuid) TO authenticated, service_role;

SELECT cron.schedule('tick_chat_schedules', '* * * * *', 'SELECT public.tick_chat_schedules()');

DO $check$
BEGIN
  ASSERT (SELECT count(*) FROM cron.job WHERE jobname = 'tick_chat_schedules') = 1,
    'tick_chat_schedules should be scheduled once';
  ASSERT public.chat_schedules_secret() IS NOT NULL, 'chat_schedules_secret should be in the vault';
  ASSERT to_regprocedure('public.cron_matches_now(text, text, timestamptz)') IS NOT NULL,
    'cron_matches_now should exist';
END
$check$;

COMMIT;
