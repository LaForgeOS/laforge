-- La Forge has no missions: Blueprints stayed in the nicespaceship/nice
-- archive. No mission has a schedule and none has run since September, but
-- both jobs still fire every minute. Their functions stay, so scheduling them
-- again brings missions back:
--   SELECT cron.schedule('tick_mission_schedules', '* * * * *', 'SELECT public.tick_mission_schedules()');
--   SELECT cron.schedule('drain_mission_runs', '* * * * *', 'SELECT public.drain_mission_runs()');

BEGIN;

DO $unschedule$
DECLARE
  job_name text;
BEGIN
  FOREACH job_name IN ARRAY ARRAY['tick_mission_schedules', 'drain_mission_runs'] LOOP
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = job_name) THEN
      PERFORM cron.unschedule(job_name);
    END IF;
  END LOOP;
END
$unschedule$;

DO $check$
BEGIN
  ASSERT NOT EXISTS (
    SELECT 1 FROM cron.job WHERE jobname IN ('tick_mission_schedules', 'drain_mission_runs')
  ), 'mission cron jobs should be unscheduled';
  ASSERT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'model_watch_daily'),
    'model_watch_daily should still be scheduled';
END
$check$;

COMMIT;
