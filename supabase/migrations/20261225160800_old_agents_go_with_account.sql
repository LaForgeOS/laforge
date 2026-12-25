-- What someone made in the old app goes with their account: until now it
-- stayed for ever, with no owner. What accounts deleted earlier left behind
-- is not touched here.
do $do$
declare
  t text;
  fk text;
begin
  foreach t in array array['agent_blueprints', 'spaceship_blueprints', 'capabilities'] loop
    select c.conname into fk
      from pg_catalog.pg_constraint c
      join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.conrelid = format('public.%I', t)::regclass and c.contype = 'f'
       and cardinality(c.conkey) = 1 and a.attname = 'creator_id'
       and c.confrelid = 'auth.users'::regclass;
    if fk is null then raise exception '%.creator_id is not as expected', t; end if;
    execute format('alter table public.%I drop constraint %I, add constraint %I foreign key (creator_id) references auth.users(id) on delete cascade', t, fk, fk);
  end loop;
end
$do$;
