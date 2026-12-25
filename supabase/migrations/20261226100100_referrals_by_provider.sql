-- A friend who joins through a referral link with Google or GitHub counts
-- too. That sign-up can't carry the link's code, as one by email does
-- (handle_new_user_referral), so the app sends it after the first sign-in.
create or replace function public.claim_referral(p_ref text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me     uuid := auth.uid();
  joined timestamptz;
  who    uuid[];
begin
  if me is null or p_ref is null or p_ref !~ '^[0-9a-f]{8}$' then return false; end if;
  -- One at a time for each account: two tabs ask at once.
  perform pg_advisory_xact_lock(hashtextextended('referral:' || me::text, 0));
  -- Once, and only for an account made in the last day.
  select u.created_at into joined from auth.users u where u.id = me;
  if joined is null or joined < now() - interval '1 day'
     or exists (select 1 from public.referrals r where r.referred_id = me) then return false; end if;
  -- The one account the code begins, there before this one.
  select array_agg(u.id) into who from auth.users u
   where u.id between (p_ref || '-0000-0000-0000-000000000000')::uuid and (p_ref || '-ffff-ffff-ffff-ffffffffffff')::uuid
     and u.id <> me and u.created_at < joined;
  if cardinality(who) is distinct from 1 then return false; end if;
  insert into public.referrals (referrer_id, referred_id, status) values (who[1], me, 'pending');
  return true;
end;
$$;
revoke all on function public.claim_referral(text) from public, anon;
grant execute on function public.claim_referral(text) to authenticated;
