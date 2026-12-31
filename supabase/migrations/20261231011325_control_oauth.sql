-- OAuth for the inbound Control MCP endpoint. Only the service may exchange
-- credentials. Store digests of browser-bound tickets, codes and tokens.
create table public.control_authorizations (
  ticket_hash text primary key,
  provider text not null check (provider in ('claude', 'chatgpt')),
  state text not null check (octet_length(state) between 1 and 2048),
  challenge text not null check (length(challenge) = 43),
  user_id uuid references auth.users(id) on delete cascade,
  link_id uuid unique,
  code_hash text unique,
  expires_at timestamptz not null default now() + interval '10 minutes',
  foreign key (link_id, user_id) references public.control_links(id, user_id) on delete cascade
);
create index control_authorizations_expiry on public.control_authorizations(expires_at);
create index control_authorizations_owner on public.control_authorizations(user_id);

create table public.control_grants (
  link_id uuid primary key,
  user_id uuid not null,
  provider text not null check (provider in ('claude', 'chatgpt')),
  access_hash text not null unique,
  access_expires_at timestamptz not null,
  refresh_hash text not null unique,
  refresh_expires_at timestamptz not null,
  foreign key (link_id, user_id) references public.control_links(id, user_id) on delete cascade
);
-- Keep spent refresh digests for the grant lifetime so replay of even an
-- older token invalidates the current family. Reconnecting starts a new one.
create table public.control_spent_refresh (
  digest text primary key,
  link_id uuid not null references public.control_grants(link_id) on delete cascade
);
create index control_spent_refresh_link on public.control_spent_refresh(link_id);
alter table public.control_authorizations enable row level security;
alter table public.control_grants enable row level security;
alter table public.control_spent_refresh enable row level security;
revoke all on public.control_authorizations, public.control_grants, public.control_spent_refresh
  from public, anon, authenticated, service_role;
create index control_grants_expiry on public.control_grants(refresh_expires_at);
-- Credentials expire synchronously. Remove the residual digests even on quiet days.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('control_oauth_cleanup', '17 * * * *',
      $job$delete from public.control_authorizations where expires_at <= now();
           delete from public.control_grants where refresh_expires_at <= now();$job$);
  end if;
end;
$$;

-- The issuer, MCP resource, scope, callback and public client ID are fixed
-- for each provider by the server. Only the app's authenticated review may
-- select an inbox. Expired credentials fail even before cleanup runs.
create function public.control_oauth(p_action text, p_input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ticket text := p_input->>'ticket';
  uid uuid := (p_input->>'user_id')::uuid;
  link uuid := (p_input->>'link_id')::uuid;
  client text := p_input->>'provider';
  digest_in text := p_input->>'digest';
  pending public.control_authorizations%rowtype;
  active public.control_grants%rowtype;
  access_until timestamptz := now() + interval '1 hour';
  spent boolean;
begin
  if p_action = 'start' then
    -- Bound unauthenticated outstanding requests. No client registration
    -- records, supplied arbitrary redirect URLs or plaintext codes persist.
    perform pg_advisory_xact_lock(hashtextextended('control_oauth_start',0));
    delete from public.control_authorizations where expires_at <= now();
    delete from public.control_grants where refresh_expires_at <= now();
    if (select count(*) from public.control_authorizations) >= 4096 then return null; end if;
    insert into public.control_authorizations(ticket_hash, provider, state, challenge)
      values(ticket, client, p_input->>'state', p_input->>'challenge');
    return 'true'::jsonb;

  elsif p_action = 'authorization' then
    update public.control_authorizations set user_id = uid
      where ticket_hash = ticket and expires_at > now() and code_hash is null
        and (user_id is null or user_id = uid)
      returning * into pending;
    if not found then return null; end if;
    return jsonb_build_object('provider', pending.provider);

  elsif p_action = 'deny' then
    delete from public.control_authorizations where ticket_hash = ticket
      and user_id = uid and expires_at > now() and code_hash is null
      returning * into pending;
    if not found then return null; end if;

  elsif p_action = 'approve' then
    select provider into client from public.control_links
      where id = link and user_id = uid for update;
    if not found then return null; end if;
    select * into pending from public.control_authorizations
      where ticket_hash = ticket and user_id = uid and expires_at > now()
        and provider = client and code_hash is null for update;
    if not found then return null; end if;
    delete from public.control_authorizations where link_id = link;
    update public.control_authorizations set link_id = link, code_hash = p_input->>'code',
      expires_at = now() + interval '60 seconds' where ticket_hash = ticket;

  elsif p_action = 'exchange' then
    select link_id into link from public.control_authorizations where code_hash = digest_in;
    perform 1 from public.control_links where id = link and provider = client for update;
    if not found then return null; end if;
    delete from public.control_authorizations where link_id = link and code_hash = digest_in
      and provider = client and challenge = p_input->>'challenge' and expires_at > now()
      returning * into pending;
    if not found then return null; end if;
    -- A new provider connection may never collect another connection's pending work.
    update public.control_messages set status = 'cancelled', body = ''
      where link_id = link and status in ('pending','fetched');
    delete from public.control_grants where link_id = link;
    insert into public.control_grants(link_id, user_id, provider, access_hash, access_expires_at,
      refresh_hash, refresh_expires_at) values(link, pending.user_id, client, p_input->>'access',
      access_until, p_input->>'refresh', now() + interval '30 days');
    return '3600'::jsonb;

  elsif p_action in ('refresh','revoke') then
    select link_id into link from public.control_grants where provider = client and
      (refresh_hash = digest_in or (p_action = 'revoke' and access_hash = digest_in));
    if link is null then
      select link_id into link from public.control_spent_refresh where digest = digest_in;
    end if;
    -- Serialize on the same row as inbox sends, fetches, replies and unlink.
    perform 1 from public.control_links where id = link and provider = client for update;
    if not found then return null; end if;
    select * into active from public.control_grants
      where link_id = link and provider = client and refresh_expires_at > now() for update;
    if not found then return null; end if;
    spent := exists(select from public.control_spent_refresh where digest = digest_in and link_id = link);
    if spent or (p_action = 'revoke' and digest_in in (active.refresh_hash, active.access_hash)) then
      delete from public.control_grants where link_id = link;
      update public.control_messages set status = 'cancelled', body = ''
        where link_id = link and status in ('pending','fetched');
      return null;
    end if;
    if p_action <> 'refresh' or active.refresh_hash is distinct from digest_in then return null; end if;
    insert into public.control_spent_refresh(digest,link_id) values(digest_in,link);
    access_until := least(access_until, active.refresh_expires_at);
    update public.control_grants set refresh_hash = p_input->>'refresh', access_hash = p_input->>'access',
      access_expires_at = access_until where link_id = link;
    return to_jsonb(floor(extract(epoch from access_until-now()))::integer);
  else
    return null;
  end if;
  return jsonb_build_object('provider', pending.provider, 'state', pending.state);
end;
$$;
revoke all on function public.control_oauth(text,jsonb) from public, anon, authenticated;
grant execute on function public.control_oauth(text,jsonb) to service_role;
