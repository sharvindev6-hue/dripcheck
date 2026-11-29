#!/usr/bin/env bash
# Apply every migration to a throwaway Postgres, then apply them all again.
#
# This catches the class of drift that made the 0002 hardening "possibly not
# deployed": syntax errors, ordering mistakes and non-idempotent statements.
# Supabase is not running here, so the few auth/storage objects the migrations
# reference are stubbed with the minimum surface they need.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point at an empty Postgres database}"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
-- Minimal Supabase-compatible surface.
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid
  language sql stable as $$ select null::uuid $$;
create schema if not exists storage;

select 'create role anon' where not exists (select 1 from pg_roles where rolname = 'anon') \gexec
select 'create role authenticated' where not exists (select 1 from pg_roles where rolname = 'authenticated') \gexec
select 'create role service_role' where not exists (select 1 from pg_roles where rolname = 'service_role') \gexec
SQL

shopt -s nullglob
migrations=(supabase/migrations/*.sql)
if [ ${#migrations[@]} -eq 0 ]; then
  echo "no migrations found" >&2
  exit 1
fi

for pass in 1 2; do
  for file in "${migrations[@]}"; do
    echo "pass $pass: applying $file"
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$file"
  done
done

echo "migrations applied twice without error"
