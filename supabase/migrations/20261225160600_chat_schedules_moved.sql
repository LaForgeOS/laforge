-- Scheduled chats: the time zone is looked up only when it is new or changed
-- (it cost more than all the rest each time one ran), and a chat moved to a
-- new time may run at that time on the same day.
create or replace function public.chat_schedules_stamp()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  new.updated_at := clock_timestamp();
  if (tg_op = 'INSERT' or new.tz is distinct from old.tz)
     and not exists (select 1 from pg_catalog.pg_timezone_names where name = new.tz) then
    raise exception 'chat_schedules: % is not a time zone', new.tz using errcode = 'check_violation';
  end if;
  if tg_op = 'UPDATE' and (new.cron, new.tz) is distinct from (old.cron, old.tz) then
    new.last_run_at := null;
  end if;
  if tg_op = 'INSERT' and (select count(*) from public.chat_schedules where user_id = new.user_id) >= 20 then
    raise exception 'chat_schedules: an account can have 20 scheduled chats' using errcode = 'check_violation';
  end if;
  return new;
end;
$function$;
