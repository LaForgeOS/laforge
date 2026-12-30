-- A contribution requires both current permission and an explicit submission.
-- This RPC does not read chat history. The old mission-wide permission
-- never enrolls anyone, and old clients cannot use it to turn copying back on.
-- 20261210020000 removed table-wide client writes. Retire the remaining
-- column grants without disturbing the profile fields other features edit.
revoke insert (training_consent, training_consent_at, training_consent_version),
       update (training_consent, training_consent_at, training_consent_version)
  on public.profiles from public, anon, authenticated;
-- Retiring the program is an administrative event, not a user decision.
-- Preserve the original decision time and terms while the old copies are reviewed.
alter table public.profiles add column training_consent_retired_at timestamptz;
update public.profiles
  set training_consent = false, training_consent_retired_at = statement_timestamp()
  where training_consent;
alter table public.profiles add constraint training_consent_retired check (training_consent is false);
comment on column public.profiles.training_consent is
  'Retired. Always false. NICE-1 checks its own versioned consent.';
comment on column public.profiles.training_consent_at is
  'Time of the last user decision under the old program.';
comment on column public.profiles.training_consent_retired_at is
  'Time the old program was disabled for an account still opted in. No current permission.';

-- Only a current-version row authorizes new submissions. Withdrawal or
-- account deletion also removes contributions under earlier versions.
create table public.nice1_consent (
  user_id uuid primary key references auth.users(id) on delete cascade,
  version text not null,
  granted_at timestamptz not null default clock_timestamp()
);
create table public.nice1_contributions (
  user_id uuid not null references public.nice1_consent(user_id) on delete cascade,
  id uuid not null,
  consent_version text not null,
  created_at timestamptz not null default clock_timestamp(),
  rating text not null check (rating in ('up', 'down')),
  outcome text not null check (outcome in ('yes', 'partly', 'no', 'unknown')),
  reason text check (reason in ('accuracy', 'instructions', 'clarity', 'other')),
  model text,
  question text,
  correction text,
  primary key (user_id, id),
  check ((question is null) = (correction is null))
);

-- No direct Data API access, including reads of submitted text. As on other
-- LaForge tables, require MFA even if a permissive policy is added later.
alter table public.nice1_consent enable row level security;
alter table public.nice1_contributions enable row level security;
revoke all on public.nice1_consent, public.nice1_contributions
  from public, anon, authenticated, service_role;
create policy mfa_required on public.nice1_consent as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));
create policy mfa_required on public.nice1_contributions as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));

create function public.nice1_feedback(
  p_user_id uuid, p_action text, p_version text, p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  current_version constant text := 'nice1-v1';
  enabled boolean;
  item_id uuid;
  q text;
  a text;
  old_item public.nice1_contributions%rowtype;
begin
  -- A stale dialog must never submit to a different signed-in account.
  if me is null or me is distinct from p_user_id
    or (auth.jwt() ->> 'role') is distinct from 'authenticated'
    or (auth.jwt() ->> 'is_anonymous') is distinct from 'false'
    or public.mfa_satisfied() is not true
    or not exists (select from auth.users u where u.id = me and u.is_anonymous is false)
  then
    raise exception 'nice1_auth_required' using errcode = '42501';
  end if;
  if p_version is distinct from current_version then
    raise exception 'nice1_version_changed' using errcode = '22023';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object'
    or octet_length(p_payload::text) > 26000
    or coalesce(p_action, '') not in ('status', 'enable', 'disable', 'delete', 'submit')
    or (p_action in ('status', 'enable', 'disable') and p_payload <> '{}'::jsonb)
  then
    raise exception 'nice1_invalid_payload' using errcode = '22023';
  end if;

  -- Serialize consent changes, submissions and capacity checks across tabs.
  perform pg_advisory_xact_lock(hashtextextended('nice1_feedback:' || me::text, 0));
  if p_action = 'enable' then
    -- Renew consent in place. A retry keeps the original grant time, and
    -- each earlier contribution retains the terms under which it was sent.
    insert into public.nice1_consent as c (user_id, version) values (me, current_version)
      on conflict (user_id) do update
        set version = excluded.version, granted_at = excluded.granted_at
        where c.version is distinct from excluded.version;
  elsif p_action = 'disable' then
    delete from public.nice1_consent where user_id = me;
  end if;

  enabled := exists (
    select from public.nice1_consent where user_id = me and version = current_version
  );
  if p_action in ('submit', 'delete') then
    if coalesce(p_payload->>'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      raise exception 'nice1_invalid_payload' using errcode = '22023';
    end if;
    item_id := (p_payload->>'id')::uuid;
  end if;

  if p_action = 'delete' then
    if p_payload - 'id' <> '{}'::jsonb then
      raise exception 'nice1_invalid_payload' using errcode = '22023';
    end if;
    delete from public.nice1_contributions where user_id = me and id = item_id;
  elsif p_action = 'submit' then
    if not enabled then
      raise exception 'nice1_consent_required' using errcode = '42501';
    end if;
    if p_payload - array['id','rating','outcome','reason','model','question','correction'] <> '{}'::jsonb
      or coalesce(p_payload->>'rating', '') not in ('up','down')
      or coalesce(p_payload->>'outcome', '') not in ('yes','partly','no','unknown')
      or (p_payload ? 'reason' and coalesce(p_payload->>'reason', '') not in ('accuracy','instructions','clarity','other'))
      -- Only hosted, public IDs in TokenConfig.MODELS. Never store a custom model or endpoint.
      or (p_payload ? 'model' and coalesce(p_payload->>'model', '') not in (
        'gemini-2-5-flash', 'gemma-4-31b', 'gpt-5-mini', 'gpt-oss-120b', 'grok-4-3',
        'deepseek-v4-flash', 'kimi-k2-6', 'mistral-large-4', 'mistral-small-4',
        'claude-5-5-haiku', 'gpt-6-1-terra', 'claude-4-6-sonnet', 'claude-4-7-opus',
        'claude-5-2-fable', 'gpt-5-4-pro', 'openai-o3', 'gemini-2-5-pro'
      ))
    then
      raise exception 'nice1_invalid_payload' using errcode = '22023';
    end if;

    if p_payload ?| array['question', 'correction'] then
      q := btrim(p_payload->>'question', E' \n\r\t');
      a := btrim(p_payload->>'correction', E' \n\r\t');
      if jsonb_typeof(p_payload->'question') is distinct from 'string'
        or jsonb_typeof(p_payload->'correction') is distinct from 'string'
        or char_length(q) not between 1 and 2000 or char_length(a) not between 1 and 2000
      then
        raise exception 'nice1_invalid_payload' using errcode = '22023';
      end if;

      -- Reject common sensitive patterns in either field without logging or
      -- echoing the value. These checks cannot guarantee anonymity.
      if exists (
        select from unnest(array[q, a]) input(value)
        where translate(value, E'\n\r\t', '') ~ '[[:cntrl:]]'
           or value ~ U&'[\200B-\200F\202A-\202E\2060-\206F\FEFF]'
           or btrim(normalize(value, NFKC), E' \n\r\t') = ''
           or normalize(value, NFKC) ~* (
             '@|://|www\.|\m(mailto|data|file):|-----BEGIN|\mBearer[[:space:]]+'
             || '|(api[-_ ]?key|token|secret|password|authorization)[[:space:]"'']*[:=]'
             || '|\m(sk[-_]|pk_live_|rk_live_|gh[pousr]_|github_pat_|xox[baprs]-|sbp_|sb_secret_|cfat_|AKIA|AIza|eyJ)[[:alnum:]_.-]{5,}'
             || '|[a-z0-9_=-]{32,}|([0-9][ ()+.-]*){7,}|[0-9]{3}-[0-9]{2}-[0-9]{4}'
           )
      ) then
        raise exception 'nice1_sensitive_content' using errcode = '22023';
      end if;
    end if;

    -- A retry may only repeat an identical submission. A replay cannot
    -- overwrite someone's earlier review or consume a second slot.
    select * into old_item from public.nice1_contributions where user_id = me and id = item_id;
    if found then
      if (old_item.rating, old_item.outcome, old_item.reason, old_item.model, old_item.question, old_item.correction)
          is distinct from (p_payload->>'rating', p_payload->>'outcome', p_payload->>'reason', p_payload->>'model', q, a)
      then
        raise exception 'nice1_id_conflict' using errcode = '22023';
      end if;
    elsif (select count(*) from public.nice1_contributions where user_id = me) >= 100 then
      raise exception 'nice1_limit_reached' using errcode = '22023';
    else
      insert into public.nice1_contributions
        (user_id, id, consent_version, rating, outcome, reason, model, question, correction)
        values (me, item_id, current_version, p_payload->>'rating', p_payload->>'outcome',
                p_payload->>'reason', p_payload->>'model', q, a);
    end if;
  end if;

  return jsonb_build_object(
    'version', current_version,
    'enabled', enabled,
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
