-- Synced chats: a change to one that is there is always taken; only new ones
-- count against the 20,000, and deleted ones have a limit of their own and
-- hold nothing. An account's chats have a total of 500 MB.
create or replace function public.chat_sync_items_stamp()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  new.updated_at := clock_timestamp();
  if new.deleted then new.data := '{}'; end if;
  if tg_op = 'INSERT'
     and not exists (select 1 from public.chat_sync_items where user_id = new.user_id and kind = new.kind and item_id = new.item_id)
     and (select count(*) filter (where not deleted) >= 20000 or count(*) >= 100000 from public.chat_sync_items where user_id = new.user_id) then
    raise exception 'chat_sync_items: this account has too many synced items' using errcode = 'check_violation';
  end if;
  if octet_length(new.data::text) > 20000
     and (select coalesce(sum(pg_column_size(data)), 0) from public.chat_sync_items where user_id = new.user_id) > 500000000 then
    raise exception 'chat_sync_items: this account has no room left for synced chats' using errcode = 'check_violation';
  end if;
  return new;
end;
$function$;
-- The other fields a browser may fill, which had no size. "not valid": rows
-- that are there already are left as they are.
alter table public.profiles add constraint profiles_display_name_size check (char_length(display_name) <= 300) not valid;
alter table public.mcp_connections add constraint mcp_connections_available_tools_size check (octet_length(available_tools::text) <= 2000000) not valid;
alter table public.chat_schedules add constraint chat_schedules_connectors_size check (pg_column_size(connectors) <= 2000) not valid;
