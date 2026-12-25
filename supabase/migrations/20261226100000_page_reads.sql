-- Web pages read for a chat, counted for each account and day beside its web
-- searches: with no limit, one account could send any number of requests to
-- other sites from La Forge's servers. Only the server reaches it. It goes in
-- before the function that calls it: a count that fails lets a page through.
begin;

alter table public.web_search_usage drop constraint if exists web_search_usage_kind_check;
alter table public.web_search_usage add constraint web_search_usage_kind_check check (kind in ('hour', 'day', 'page'));

-- Counts one page against the account's day, and returns whether it is still
-- within p_per_day.
create or replace function public.take_page_read(p_user uuid, p_per_day integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  today integer;
begin
  insert into public.web_search_usage as u (user_id, kind, window_start, count)
  values (p_user, 'page', date_trunc('day', now()), 1)
  on conflict (user_id, kind, window_start) do update set count = u.count + 1
  returning u.count into today;
  delete from public.web_search_usage
   where user_id = p_user and window_start < now() - interval '2 days';
  return today <= p_per_day;
end;
$$;
revoke all on function public.take_page_read(uuid, integer) from public, anon, authenticated;
grant execute on function public.take_page_read(uuid, integer) to service_role;

commit;
