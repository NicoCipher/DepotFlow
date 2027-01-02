-- Compare effective app schema privileges collected by the same query on a
-- hosted baseline and disposable replay. Only PostgreSQL metadata, no table
-- rows, owners' identities, grants, or mutations. Do not use this snapshot as
-- evidence for objects outside the selected schemas or for RLS/Auth parity.
with roles(name) as (values ('anon'), ('authenticated'), ('service_role')),
privileges(name) as (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'),
  ('REFERENCES'), ('TRIGGER'), ('TRUNCATE'), ('MAINTAIN')),
relations as (
  select c.oid, n.nspname as schema_name, c.relname, c.relkind
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname in ('public','private') and c.relkind in ('r','p','v','m','f')
), ledger as (
  select version, case when cardinality(statements) > 0
    then sha256(convert_to(to_jsonb(statements)::text, 'UTF8')) end as statement_sha256
  from supabase_migrations.schema_migrations
), effective as (
  select schema_name, relname, relkind, roles.name as role_name,
    jsonb_object_agg(privileges.name, has_table_privilege(roles.name, relations.oid, privileges.name)
      order by privileges.name) as acl
  from relations cross join roles cross join privileges
  group by schema_name, relname, relkind, roles.name
)
select jsonb_build_object(
  'format', 'depotflow-effective-relation-acl-v2',
  'postgres_major', current_setting('server_version_num')::int / 10000,
  'migration_ledger', coalesce((select jsonb_agg(jsonb_build_object(
    'version', version, 'statement_sha256', encode(statement_sha256, 'hex')
  ) order by version collate "C") from ledger), '[]'::jsonb),
  'relations', coalesce((select jsonb_agg(to_jsonb(effective) order by schema_name,relname,role_name) from effective),'[]'::jsonb)
) as effective_acl;
