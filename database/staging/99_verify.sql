-- STAGING ONLY, READ-ONLY. Run after 90_grants.sql. This is ONE query: every row it returns is a problem.
-- "Success. No rows returned" means all checks passed.
select 'RLS off' as problem, c.relname::text as detail
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
union all
select 'RLS on but no policy', c.relname::text
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity and c.relname <> '_mindflow_migrations'
   and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname)
union all
select 'anon table privilege', table_name || ' ' || privilege_type
  from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon'
union all
select 'anon/PUBLIC can execute', routine_name::text
  from information_schema.routine_privileges where routine_schema = 'public' and grantee in ('anon', 'PUBLIC')
union all
select 'authenticated has truncate/references/trigger', table_name || ' ' || privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER')
union all
select 'authenticated can write a system table', table_name || ' ' || privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public' and grantee = 'authenticated' and table_name in ('calendar_holidays', '_mindflow_migrations') and privilege_type <> 'SELECT'
union all
select 'authenticated cannot read (missing grant)', t.table_name::text
  from information_schema.tables t
 where t.table_schema = 'public' and t.table_name <> '_mindflow_migrations'
   and not exists (select 1 from information_schema.role_table_grants g
                    where g.table_schema = 'public' and g.table_name = t.table_name and g.grantee = 'authenticated' and g.privilege_type = 'SELECT');
