-- psql -v runtime=... under the migration owner
BEGIN;
GRANT USAGE ON SCHEMA society TO :"runtime";
GRANT SELECT ON society.directory, society.communities, society.memberships, society.roles, society.receipts TO :"runtime";
GRANT INSERT ON society.communities, society.memberships, society.roles, society.contacts TO :"runtime";
GRANT INSERT (actor, request, community, fingerprint) ON society.receipts TO :"runtime";
GRANT UPDATE (name, version) ON society.communities TO :"runtime";
GRANT UPDATE (actor) ON society.memberships, society.roles TO :"runtime";
COMMIT;
