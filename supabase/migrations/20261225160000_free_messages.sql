-- The free messages of each account in the last 24 hours, counted before a
-- model is asked, so that many sent at once, or closed before they end,
-- can't pass the limit. Only the server reaches it. It goes in before the
-- function that calls it: a count that fails lets a message through.
create table if not exists public.free_messages (
  id      uuid        primary key default gen_random_uuid(),
  user_id uuid        not null references auth.users(id) on delete cascade,
  sent_at timestamptz not null default clock_timestamp()
);
create index if not exists free_messages_by_user on public.free_messages (user_id, sent_at desc);
alter table public.free_messages enable row level security;
revoke all on public.free_messages from public, anon, authenticated;

-- Takes one of the account's free messages. Back comes its id, to give it
-- back should the model fail, or, when none is left, the time the next one
-- comes back: a day after the oldest was sent.
create or replace function public.take_free_message(p_user uuid, p_limit integer)
returns table (id uuid, back_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  oldest timestamptz;
begin
  -- One at a time for each account, so that each sees those before it.
  perform pg_advisory_xact_lock(hashtextextended('free_message:' || p_user::text, 0));
  delete from public.free_messages f where f.user_id = p_user and f.sent_at < now() - interval '24 hours';
  select f.sent_at into oldest from public.free_messages f
   where f.user_id = p_user order by f.sent_at desc offset p_limit - 1 limit 1;
  if oldest is not null then
    return query select null::uuid, oldest + interval '24 hours';
    return;
  end if;
  return query insert into public.free_messages as f (user_id) values (p_user) returning f.id, null::timestamptz;
end;
$$;
revoke all on function public.take_free_message(uuid, integer) from public, anon, authenticated;
grant execute on function public.take_free_message(uuid, integer) to service_role;
grant select, delete on public.free_messages to service_role;
