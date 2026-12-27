-- One-time move of Mehfil's tables to a mehfil_ prefix, for a Supabase project shared with other apps.
-- Rows and links are kept (tables are renamed, not copied). Safe to run again. Run it BEFORE the new schema.sql.
begin;

do $$
declare
  r record;
  has_columns boolean;
  found text;
begin
  if to_regclass('public.mehfil_events') is null and not exists (
       select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'share_token') then
    raise exception 'Mehfil''s tables were not found in this database. Nothing was changed.';
  end if;

  -- 1. Rename Mehfil's tables. A table is only touched if it has Mehfil's own columns.
  for r in select * from (values
      ('events',             array['share_token','host_names']),
      ('guests',             array['event_id','group_name']),
      ('schedule_items',     array['event_id','dress_code']),
      ('updates',            array['event_id','message']),
      ('memories',           array['event_id','caption']),
      ('wishes',             array['event_id','message']),
      ('tasks',              array['event_id','due_date']),
      ('vendors',            array['event_id','quoted']),
      ('expenses',           array['event_id','vendor_id']),
      ('event_members',      array['event_id','user_id']),
      ('push_subscriptions', array['event_id','audience']),
      ('rate_limits',        array['hits','reset_at'])
    ) as t(name, cols)
  loop
    if to_regclass('public.mehfil_' || r.name) is not null or to_regclass('public.' || r.name) is null then continue; end if;
    select count(*) = array_length(r.cols, 1) into has_columns from information_schema.columns
      where table_schema = 'public' and table_name = r.name and column_name = any (r.cols);
    if has_columns then execute format('alter table public.%I rename to %I', r.name, 'mehfil_' || r.name); end if;
  end loop;

  -- 2. Rename their indexes too, so the original names are free again.
  for r in select indexname from pg_indexes
    where schemaname = 'public' and tablename like 'mehfil\_%' and indexname not like 'mehfil\_%'
  loop
    execute format('alter index public.%I rename to %I', r.indexname, 'mehfil_' || r.indexname);
  end loop;

  -- 3. Give the other app its table names back (set aside earlier by Mehfil's old setup script).
  for r in select * from (values ('expenses', 'group_id'), ('push_subscriptions', 'user_id')) as t(name, col)
  loop
    if to_regclass('public.' || r.name) is not null then continue; end if;
    select c.table_name into found from information_schema.columns c
      where c.table_schema = 'public' and c.column_name = r.col and c.table_name ~ ('^' || r.name || '_old_[0-9]{14}$')
      order by c.table_name limit 1;
    if found is not null then execute format('alter table public.%I rename to %I', found, r.name); end if;
  end loop;
end $$;

notify pgrst, 'reload schema';  -- make the API see the new names at once
commit;

-- What you have now:
select table_name from information_schema.tables
where table_schema = 'public' and (table_name like 'mehfil\_%' or table_name like 'expenses%' or table_name like 'push\_subscriptions%')
order by 1;
