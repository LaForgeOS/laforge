-- Scheduled chats due at the same minute: one wake for every three waiting,
-- up to 20 at once, instead of three chats a minute for everyone.
-- The function answers its three at the same time.
do $do$
declare src text := pg_get_functiondef('public.tick_chat_schedules()'::regprocedure);
begin
  src := replace(src, $a$  IF EXISTS (
    SELECT 1 FROM public.chat_schedule_runs
     WHERE attempts < 3
       AND (status = 'queued' OR (status = 'running' AND claimed_at < now_utc - interval '3 minutes'))
  ) THEN
    PERFORM public.chat_schedules_wake();
  END IF;$a$, $b$  PERFORM public.chat_schedules_wake()
     FROM generate_series(1, LEAST(20, (
       SELECT ceil(count(*) / 3.0)::integer FROM public.chat_schedule_runs
        WHERE attempts < 3
          AND (status = 'queued' OR (status = 'running' AND claimed_at < now_utc - interval '3 minutes'))
     )));$b$);
  if src not like '%LEAST(20%' then raise exception 'tick_chat_schedules is not as expected'; end if;
  execute src;
end
$do$;
