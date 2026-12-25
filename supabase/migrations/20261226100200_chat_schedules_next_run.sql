-- Scheduled chats: when each one runs next is worked out as it is saved and
-- after each run, and kept. The minute job asked every schedule whether this
-- very minute was its time. So on the nights the clocks change, one set for
-- between 1 and 3 ran twice or not at all, and one due while the database
-- was restarting was skipped for the day.
begin;

alter table public.chat_schedules add column if not exists next_run_at timestamptz;
create index if not exists chat_schedules_due on public.chat_schedules (next_run_at) where enabled;

-- The first time after p_after that the rule names, within a year. A local
-- time the clocks skip that day comes an hour later, and one they repeat
-- comes once: each stands for one moment.
create or replace function public.chat_schedule_next(p_cron text, p_tz text, p_after timestamptz)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
declare
  f    text[] := string_to_array(p_cron, ' ');
  day  timestamp := date_trunc('day', p_after at time zone p_tz);
  due  timestamptz;
begin
  for i in 0..366 loop
    if public.cron_matches_now(concat_ws(' ', '*', '*', f[3], f[4], f[5]), 'UTC', day at time zone 'UTC') then
      select min(t.at) into due
        from (select (day + make_interval(hours => h, mins => m)) at time zone p_tz as at
                from generate_series(0, 23) h, generate_series(0, 59) m
               where public._cron_field_matches(f[2], h, 0, 23) and public._cron_field_matches(f[1], m, 0, 59)) t
       where t.at > p_after;
      if due is not null then return due; end if;
    end if;
    day := day + interval '1 day';
  end loop;
  return null;
end;
$$;
revoke all on function public.chat_schedule_next(text, text, timestamptz) from public, anon, authenticated;

-- As before (20261225160600), and the next run, which only the database
-- writes: that is why it now runs with the owner's rights.
create or replace function public.chat_schedules_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
  if tg_op = 'INSERT' or (new.cron, new.tz, new.enabled) is distinct from (old.cron, old.tz, old.enabled) then
    new.next_run_at := public.chat_schedule_next(new.cron, new.tz, clock_timestamp());
  end if;
  return new;
end;
$$;
revoke all on function public.chat_schedules_stamp() from public, anon, authenticated;

-- Those there already. One due in the last two minutes that hasn't run yet
-- still does.
update public.chat_schedules
   set next_run_at = public.chat_schedule_next(cron, tz, greatest(now() - interval '2 minutes', last_run_at))
 where next_run_at is null;

create or replace function public.tick_chat_schedules()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
  queued integer := 0;
  now_utc timestamptz := clock_timestamp();
begin
  for s in
    select id, user_id, prompt, model, cron, tz, next_run_at
      from public.chat_schedules
     where enabled and next_run_at <= now_utc
       and (last_run_at is null or last_run_at < now_utc - interval '55 minutes')
     for update skip locked
  loop
    begin
      update public.chat_schedules set next_run_at = public.chat_schedule_next(s.cron, s.tz, now_utc) where id = s.id;
      -- Up to an hour late it still runs. Later than that, or while one of
      -- its runs is still open, it waits for the next time.
      if s.next_run_at < now_utc - interval '1 hour'
         or exists (select 1 from public.chat_schedule_runs where schedule_id = s.id and status in ('queued', 'running')) then continue; end if;
      insert into public.chat_schedule_runs (schedule_id, user_id, prompt, model)
        values (s.id, s.user_id, s.prompt, s.model);
      update public.chat_schedules set last_run_at = now_utc where id = s.id;
      queued := queued + 1;
    exception when others then
      raise warning 'tick_chat_schedules: schedule % skipped: %', s.id, sqlerrm;
    end;
  end loop;

  update public.chat_schedule_runs
     set status = 'error', error = 'It stopped before it finished, three times.', finished_at = now_utc
   where status = 'running' and attempts >= 3 and claimed_at < now_utc - interval '3 minutes';

  delete from public.chat_schedule_runs where queued_at < now_utc - interval '90 days';

  -- One wake for every three waiting, up to 20 at once.
  perform public.chat_schedules_wake()
     from generate_series(1, least(20, (
       select ceil(count(*) / 3.0)::integer from public.chat_schedule_runs
        where attempts < 3
          and (status = 'queued' or (status = 'running' and claimed_at < now_utc - interval '3 minutes'))
     )));
  return queued;
end;
$$;
revoke all on function public.tick_chat_schedules() from public, anon, authenticated;
grant execute on function public.tick_chat_schedules() to service_role;

do $check$
declare
  next_at constant regprocedure := 'public.chat_schedule_next(text, text, timestamptz)';
begin
  -- Every day at 1:30 in New York: once on the night the clocks go back.
  assert public.chat_schedule_next('30 1 * * *', 'America/New_York', '2027-11-06 05:30:01+00') = '2027-11-07 06:30+00', next_at || ': clocks back';
  assert public.chat_schedule_next('30 1 * * *', 'America/New_York', '2027-11-07 06:30:01+00') = '2027-11-08 06:30+00', next_at || ': the day after';
  -- At 2:30, on the night they skip from 2 to 3: at 3:30.
  assert public.chat_schedule_next('30 2 * * *', 'America/New_York', '2027-03-13 07:30:01+00') = '2027-03-14 07:30+00', next_at || ': clocks forward';
  assert public.chat_schedule_next('30 2 * * *', 'America/New_York', '2027-03-14 07:30:01+00') = '2027-03-15 06:30+00', next_at || ': the day after that';
  -- Weekdays at 8: Monday after Friday. Once a week: the same day a week on.
  assert public.chat_schedule_next('0 8 * * 1,2,3,4,5', 'UTC', '2027-01-08 08:00+00') = '2027-01-11 08:00+00', next_at || ': weekdays';
  assert public.chat_schedule_next('0 8 * * 1', 'UTC', '2027-01-11 08:00+00') = '2027-01-18 08:00+00', next_at || ': weekly';
  assert public.chat_schedule_next('0 8 30 2 *', 'UTC', '2027-01-11 08:00+00') is null, next_at || ': never';
  assert not has_function_privilege('authenticated', next_at, 'EXECUTE'), next_at || ' should be closed to accounts';
  assert not has_column_privilege('authenticated', 'public.chat_schedules', 'next_run_at', 'UPDATE'), 'next_run_at should be the database''s';
end
$check$;

commit;
