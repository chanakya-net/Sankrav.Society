#!/bin/sh
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\set password `cat /run/db/runtime`
CREATE ROLE society_runtime LOGIN PASSWORD :'password' NOSUPERUSER NOBYPASSRLS;
\i /migrations/001_login.sql
GRANT USAGE ON SCHEMA society_login TO society_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA society_login TO society_runtime;
\i /migrations/002_communities.sql
\set runtime society_runtime
\i /migrations/002_communities_grants.sql
\i /migrations/003_signal_retries.sql
\i /migrations/003_owners.sql
\i /migrations/003_owners_grants.sql
\i /migrations/004_owners_rls_plan.sql
\i /migrations/005_owners_unit_key_collation.sql
\i /migrations/006_maintenance.sql
\i /migrations/006_maintenance_grants.sql
SQL
