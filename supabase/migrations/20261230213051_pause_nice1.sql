-- Pause training enrollment and contributions, including from installed clients.
-- Keep existing receipts, consent history and deletions intact. These constraints
-- reject inserts and updates even from a caller still using the old function.
-- NOT VALID lets existing rows stay in place without rewriting any decisions.
alter table public.nice1_consent
  add constraint nice1_consent_paused check (false) not valid;
alter table public.nice1_contributions
  add constraint nice1_contributions_paused check (false) not valid;

create or replace function public.nice1_feedback(
  p_user_id uuid, p_action text, p_version text, p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null or me is distinct from p_user_id
    or (auth.jwt() ->> 'role') is distinct from 'authenticated'
    or (auth.jwt() ->> 'is_anonymous') is distinct from 'false'
    or public.mfa_satisfied() is not true
    or not exists (select from auth.users u where u.id = me and u.is_anonymous is false)
  then
    raise exception 'nice1_auth_required' using errcode = '42501';
  end if;
  if p_action in ('enable','submit') then
    raise exception 'nice1_paused' using errcode = '42501';
  end if;
  if p_version is distinct from 'nice1-v1' then
    raise exception 'nice1_version_changed' using errcode = '22023';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object'
    or coalesce(p_action, '') not in ('status','disable','delete')
    or (p_action <> 'delete' and p_payload <> '{}'::jsonb)
    or (p_action = 'delete' and (p_payload - 'id' <> '{}'::jsonb
      or coalesce(p_payload->>'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'))
  then
    raise exception 'nice1_invalid_payload' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('nice1_feedback:' || me::text, 0));
  if p_action = 'disable' then
    delete from public.nice1_consent where user_id = me;
  elsif p_action = 'delete' then
    delete from public.nice1_contributions where user_id = me and id = (p_payload->>'id')::uuid;
  end if;

  return jsonb_build_object(
    'version', 'nice1-v1', 'enabled', false, 'paused', true,
    'has_consent', exists (select from public.nice1_consent where user_id = me),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'created_at', created_at, 'rating', rating, 'example', question is not null
      ) order by created_at desc, id)
      from public.nice1_contributions where user_id = me
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.nice1_feedback(uuid, text, text, jsonb)
  from public, anon, service_role;
grant execute on function public.nice1_feedback(uuid, text, text, jsonb) to authenticated;
