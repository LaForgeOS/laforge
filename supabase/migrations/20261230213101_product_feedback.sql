-- Voluntary product ratings. No conversation, model, examples, free text,
-- or link to NICE-1 consent or contributions. Never import historical votes.
create table public.product_ratings (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  rating text not null check (rating in ('up','down')),
  outcome text not null check (outcome in ('yes','partly','no','unknown')),
  reason text check (reason in ('accuracy','instructions','clarity','other')),
  primary key (user_id, id)
);
comment on table public.product_ratings is
  'User-submitted LaForge product feedback only. Exclude from model training and evaluation.';
alter table public.product_ratings enable row level security;
revoke all on public.product_ratings from public, anon, authenticated, service_role;
create policy mfa_required on public.product_ratings as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));

-- The only client entry point. Scope every operation to a verified signed-in
-- account and serialize changes so retries cannot duplicate a rating.
create function public.product_feedback(
  p_user_id uuid, p_action text, p_version text, p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  item_id uuid;
  prior public.product_ratings%rowtype;
begin
  if me is null or me is distinct from p_user_id
    or (auth.jwt() ->> 'role') is distinct from 'authenticated'
    or (auth.jwt() ->> 'is_anonymous') is distinct from 'false'
    or public.mfa_satisfied() is not true
    or not exists (select from auth.users u where u.id = me and u.is_anonymous is false)
  then
    raise exception 'product_auth_required' using errcode = '42501';
  end if;
  if p_version is distinct from 'product-v1' then
    raise exception 'product_version_changed' using errcode = '22023';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object'
    or octet_length(p_payload::text) > 512
    or coalesce(p_action, '') not in ('status','submit','delete','clear')
    or (p_action in ('status','clear') and p_payload <> '{}'::jsonb)
  then
    raise exception 'product_invalid_payload' using errcode = '22023';
  end if;
  if p_action in ('submit','delete') then
    if coalesce(p_payload->>'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      raise exception 'product_invalid_payload' using errcode = '22023';
    end if;
    item_id := (p_payload->>'id')::uuid;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('product_feedback:' || me::text, 0));
  if p_action = 'clear' then
    delete from public.product_ratings where user_id = me;
  elsif p_action = 'delete' then
    if p_payload - 'id' <> '{}'::jsonb then
      raise exception 'product_invalid_payload' using errcode = '22023';
    end if;
    delete from public.product_ratings where user_id = me and id = item_id;
  elsif p_action = 'submit' then
    if p_payload - array['id','rating','outcome','reason'] <> '{}'::jsonb
      or coalesce(p_payload->>'rating','') not in ('up','down')
      or coalesce(p_payload->>'outcome','') not in ('yes','partly','no','unknown')
      or (p_payload ? 'reason' and coalesce(p_payload->>'reason','') not in ('accuracy','instructions','clarity','other'))
    then
      raise exception 'product_invalid_payload' using errcode = '22023';
    end if;
    select * into prior from public.product_ratings where user_id = me and id = item_id;
    if found then
      if (prior.rating, prior.outcome, prior.reason)
          is distinct from (p_payload->>'rating', p_payload->>'outcome', p_payload->>'reason')
      then
        raise exception 'product_id_conflict' using errcode = '22023';
      end if;
    elsif (select count(*) from public.product_ratings where user_id = me) >= 100 then
      raise exception 'product_limit_reached' using errcode = '22023';
    else
      insert into public.product_ratings(user_id, id, rating, outcome, reason)
        values (me, item_id, p_payload->>'rating', p_payload->>'outcome', p_payload->>'reason');
    end if;
  end if;

  return jsonb_build_object(
    'version', 'product-v1',
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'created_at', created_at, 'rating', rating, 'outcome', outcome, 'reason', reason
      ) order by created_at desc, id)
      from public.product_ratings where user_id = me
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.product_feedback(uuid, text, text, jsonb)
  from public, anon, service_role;
grant execute on function public.product_feedback(uuid, text, text, jsonb) to authenticated;
