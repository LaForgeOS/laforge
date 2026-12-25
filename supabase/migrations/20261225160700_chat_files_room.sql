-- The room left for synced files, found by the index Storage has on names
-- instead of by reading everybody's files. '0' is the letter after '/'.
create or replace function public.chat_files_room()
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select count(*) < 5000
     and coalesce(sum((o.metadata ->> 'size')::bigint), 0) < 1073741824
  from storage.objects o
  where o.bucket_id = 'chat-files'
    and o.name operator(pg_catalog.~>=~) ((select auth.uid())::text || '/')
    and o.name operator(pg_catalog.~<~) ((select auth.uid())::text || '0');
$function$;
