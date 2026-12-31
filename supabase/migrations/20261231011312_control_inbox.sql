-- Control holds only explicitly shared text. No messages, bearer tokens or
-- provider permissions are attached to chat sync, imports or model feedback.
create table public.control_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('claude','chatgpt')),
  title text not null check (length(btrim(title)) between 1 and 80 and title !~ '[[:cntrl:]]'),
  created_at timestamptz not null default clock_timestamp(),
  unique (id,user_id)
);
create index control_links_owner on public.control_links(user_id,created_at);
create table public.control_messages (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.control_links(id) on delete cascade,
  request_id uuid not null,
  body text not null,
  reply text,
  status text not null default 'pending' check (status in ('pending','fetched','answered','cancelled')),
  created_at timestamptz not null default clock_timestamp(),
  unique (link_id,request_id),
  check (case when status='cancelled' then body='' else length(body) between 1 and 8000 end),
  check ((status='answered') = (reply is not null) and length(reply) between 1 and 8000)
);
create unique index control_one_waiting on public.control_messages(link_id) where status in ('pending','fetched');
create index control_messages_time on public.control_messages(created_at);

alter table public.control_links enable row level security;
alter table public.control_messages enable row level security;
revoke all on public.control_links, public.control_messages from public, anon, authenticated, service_role;

-- Only the edge function calls this. Each operation accepts *either* a verified
-- LaForge identity *or* a hashed OAuth access token for exactly one link.
-- control_grants is defined by the immediately following OAuth migration.
create function public.control_inbox(
  p_action text, p_user_id uuid default null, p_args jsonb default '{}', p_access_hash text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  link public.control_links;
  msg public.control_messages;
  link_key uuid;
  wanted uuid;
  result jsonb;
  cutoff timestamptz := clock_timestamp() - interval '30 days';
  connected boolean;
  remote boolean := p_access_hash is not null;
begin
  if p_action is null or jsonb_typeof(p_args) is distinct from 'object' then
    return '{"error":"invalid"}';
  end if;
  if remote then
    if p_user_id is not null or p_action not in ('authenticate','fetch','reply') then
      return '{"error":"unauthorized"}';
    end if;
    select g.link_id into link_key from public.control_grants g
      where g.access_hash=p_access_hash and g.access_expires_at>clock_timestamp();
    if not found then return '{"error":"unauthorized"}'; end if;
    if p_action='authenticate' then return '{"ok":true}'; end if;
  elsif p_user_id is null or p_action not in ('list','create','unlink','read','send','cancel','status') then
    return '{"error":"invalid"}';
  elsif p_action='list' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',l.id,'title',l.title,'provider',l.provider,
      'connected',coalesce(greatest(g.refresh_expires_at,g.access_expires_at)>clock_timestamp(),false)
    ) order by l.created_at,l.id),'[]'::jsonb)
      into result from public.control_links l
      left join public.control_grants g on g.link_id=l.id
      where l.user_id=p_user_id;
    return jsonb_build_object('links',result);
  elsif p_action='create' then
    perform pg_advisory_xact_lock(hashtextextended('control:'||p_user_id::text,0));
    if (select count(*) from public.control_links where user_id=p_user_id) >= 20 then
      return '{"error":"too_many_links"}';
    end if;
    insert into public.control_links(user_id,provider,title)
      values (p_user_id,p_args->>'provider',btrim(p_args->>'title')) returning * into link;
    return jsonb_build_object('link',jsonb_build_object(
      'id',link.id,'title',link.title,'provider',link.provider,'connected',false));
  else
    link_key := (p_args->>'linkId')::uuid;
  end if;

  -- Serialize against unlink, reconnect, cancel and other deliveries. Check the
  -- token again after waiting so a revoked grant cannot fetch or answer.
  select * into link from public.control_links l
    where l.id=link_key and (remote or l.user_id=p_user_id) for update;
  if not found then
    return jsonb_build_object('error',case when remote then 'unauthorized' else 'not_found' end);
  end if;
  if remote then
    perform 1 from public.control_grants g where g.link_id=link.id and g.access_hash=p_access_hash
      and g.access_expires_at>clock_timestamp() for share;
    if not found then return '{"error":"unauthorized"}'; end if;
  elsif p_action='unlink' then
    delete from public.control_links where id=link.id;
    return '{"ok":true}';
  end if;

  delete from public.control_messages where link_id=link.id and created_at<=cutoff;
  if p_action='status' then
    -- Poll one message without returning the text of the entire inbox.
    select m.status into msg.status from public.control_messages m
      where m.link_id=link.id and m.id=(p_args->>'messageId')::uuid;
    return jsonb_build_object('status',msg.status);
  elsif p_action='read' then
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id',m.id,'text',m.body,'reply',m.reply,'status',m.status,'createdAt',m.created_at
    )) order by m.created_at,m.id),'[]'::jsonb)
    into result from public.control_messages m where m.link_id=link.id;
    return jsonb_build_object('messages',result);
  elsif p_action='fetch' then
    -- Redelivery is intentional until a reply or cancellation wins the lock.
    select * into msg from public.control_messages m
      where m.link_id=link.id and m.status in ('pending','fetched');
    if not found then return '{"message":null}'; end if;
    if msg.status='pending' then
      update public.control_messages set status='fetched' where id=msg.id;
    end if;
    return jsonb_build_object('message',jsonb_build_object('messageId',msg.id,'text',msg.body));
  elsif p_action='send' then
    wanted := (p_args->>'requestId')::uuid;
    select * into msg from public.control_messages m where m.link_id=link.id and m.request_id=wanted;
    if found then
      if msg.body is distinct from p_args->>'text' then return '{"error":"conflict"}'; end if;
    else
      select greatest(g.refresh_expires_at,g.access_expires_at)>clock_timestamp()
        into connected from public.control_grants g where g.link_id=link.id for share;
      if connected is not true then return '{"error":"disconnected"}'; end if;
      if exists (select from public.control_messages where link_id=link.id and status in ('pending','fetched')) then
        return '{"error":"busy"}';
      end if;
      insert into public.control_messages(link_id,request_id,body)
        values (link.id,wanted,p_args->>'text') returning * into msg;
      delete from public.control_messages where id in (
        select m.id from public.control_messages m where m.link_id=link.id and m.id<>msg.id
        order by m.created_at desc,m.id desc offset 99);
    end if;
  else
    select * into msg from public.control_messages m
      where m.link_id=link.id and m.id=(p_args->>'messageId')::uuid;
    if not found then return '{"error":"not_found"}'; end if;
    if p_action='reply' then
      if msg.status='fetched' then
        update public.control_messages set status='answered', reply=p_args->>'reply' where id=msg.id;
      elsif msg.status<>'answered' or msg.reply is distinct from p_args->>'reply' then
        return '{"error":"conflict"}';
      end if;
      return '{"ok":true}';
    end if;
    if msg.status='answered' then return '{"error":"conflict"}'; end if;
    update public.control_messages set status='cancelled', body='' where id=msg.id returning * into msg;
  end if;
  return jsonb_build_object('message',jsonb_strip_nulls(jsonb_build_object(
    'id',msg.id,'text',msg.body,'reply',msg.reply,'status',msg.status,'createdAt',msg.created_at)));
end;
$$;
revoke all on function public.control_inbox(text,uuid,jsonb,text) from public, anon, authenticated;
grant execute on function public.control_inbox(text,uuid,jsonb,text) to service_role;

-- Production already uses pg_cron. A local PostgreSQL instance without it
-- still enforces the cutoff on every read, send, fetch, cancel and reply.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('control_message_cleanup', '25 * * * *',
      $job$delete from public.control_messages where created_at<=clock_timestamp()-interval '30 days'$job$);
  end if;
end;
$$;
