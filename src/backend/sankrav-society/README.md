# Society backend

Prepare the [Identity packages](../../../eng/identity-packages.md) with Python 3, then use the pinned SDK and test runner from src/backend.

```sh
python3 ../../eng/bootstrap-packages.py
dotnet build Sankrav.Society.slnx -c Release
dotnet test --solution Sankrav.Society.slnx -c Release --no-build
dotnet run --project sankrav-society/Sankrav.Society.Api --urls http://localhost:5080
```

Unit projects check direct project references. The integration test starts an in-memory API host.
See [architecture](architecture_doc/architecture.md) for dependency rules.

## Wolverine

Development compiles handlers at runtime. Production requires static handlers. From src/backend, generate them before building or publishing for production.

```sh
./generate-release.sh
dotnet build Sankrav.Society.slnx -c Release
```

Regenerate after handler or model changes. The script restores the local EF tool and regenerates both Wolverine handlers and the EF compiled model. Generated code stays out of Git. The health probe exercises in-process dispatch.
Register application validators through assembly scanning. No external message transport is configured.

NuGet.Config maps the pinned Sankrav Identity packages to the verified local feed in eng/identity.
The package references provide the client libraries. Sign-in still requires application configuration.

## Society login

Use a dedicated PostgreSQL database and an existing Society workload assignment. Apply
`psql -v ON_ERROR_STOP=1 -f migrations/001_login.sql` once from src/backend under the migration role.
Grant the runtime role USAGE on society_login and SELECT, INSERT, UPDATE, DELETE on its tables.
The API never applies migrations. Use the same database for all replicas of one deployment only.

Supply the following environment variables through deployment configuration and a secret store.

- `ConnectionStrings__Society` holds the restricted Npgsql connection string.
- `Login__Issuer`, `Login__Publisher`, `Login__Workload`, `Login__PublicOrigin` and `Login__ReceiverOrigin`
  must match the approved binding. Use distinct HTTPS DNS origins without a trailing slash.
- `Login__Certificate` and `Login__PrivateKey` point to PEM files for publisher mutual TLS.
- `Login__KeyDirectory` is writable, persistent and shared among Society replicas. Set
  `Login__ProtectionCertificate` and `Login__ProtectionKey` to the RSA PEM pair protecting that key ring.
- Optional `Login__SmokeSubject` identifies the approved test subject for runtime smoke acknowledgement.

Keep the receiver origin private. Route only /internal/identity/events and /internal/identity/backchannel-logout
there. Route /api/auth and /auth/identity on the public host to the API before Angular fallback.
Use HTTPS to Kestrel with the original Host. Redact auth paths' query strings, headers and bodies at ingress.
Use the openid scope with MFA. Leave invitations and event confirmation disabled.
Without Login configuration the health probe remains available and login requests return 503.

The integration suite runs a disposable PostgreSQL 17 container and simulated Identity endpoints.
Run `../../scripts/quality/login-coverage.sh` for the 94% aggregate line, branch and method gates
across all four test projects in Debug with portable symbols. Generated Wolverine and compiler output are excluded.

## Apartment communities

Apply 001 first. For an existing login deployment, run the following once against its database
with the migration owner, replacing `society_runtime` with the API's restricted login role.

```sh
psql -v ON_ERROR_STOP=1 -f migrations/002_communities.sql
psql -v ON_ERROR_STOP=1 -v runtime=society_runtime -f migrations/002_communities_grants.sql
psql -v ON_ERROR_STOP=1 -f migrations/003_signal_retries.sql
```

Keep the runtime role separate from the migration owner. It must have neither superuser
nor BYPASSRLS privileges. Do not use blanket grants for the society schema. The tests apply
the same grant script. Route the public HTTPS prefix `/api/communities` to the API including
child paths and PATCH. Leave `/app/**` to the Angular fallback. Ship the database before the API
and the API before the web build. The older login build can run with the additive schema in place.

Run `./generate-release.sh` before the Release checks above to exercise the compiled EF model.
The coverage command also covers community code. Use disposable PostgreSQL and synthetic
Identity for local tests. Never seed development accounts in a deployed database.

### Monthly maintenance

After migration 005 and before deploying the API that reads the column, apply the following once as migration owner.

```sh
psql -v ON_ERROR_STOP=1 -f migrations/006_maintenance.sql
psql -v ON_ERROR_STOP=1 -v runtime=society_runtime -f migrations/006_maintenance_grants.sql
```

The migration only adds a nullable column, so the previous API keeps working with it in place. Route PUT on
`/api/communities/*/maintenance` and `/api/communities/*/units/maintenance` to the API.

### Apartment owner register

After migration 002 and before deploying the wizard, apply the following files once as migration owner.

```sh
psql -v ON_ERROR_STOP=1 -f migrations/003_owners.sql
psql -v ON_ERROR_STOP=1 -v runtime=society_runtime -f migrations/003_owners_grants.sql
psql -v ON_ERROR_STOP=1 -f migrations/004_owners_rls_plan.sql
psql -v ON_ERROR_STOP=1 -f migrations/005_owners_unit_key_collation.sql
```

Allow up to 384 KiB (393,216 bytes) for POST to the community collection and its /{id}/owners route.
Scrub query strings on `/api/communities/*/owners` at ingress, reverse proxies and APMs so search
fragments (`q`) and unit cursors (`after`) are never written to access logs.

Administrators can call `GET /api/communities/{id}/owners` with a valid session cookie and
optional `limit` (default 25, max 100, 0 for the counts alone), `after` (unit-key cursor), and `q` (search up to 120 chars).
The response returns `{ totalCount, filteredCount, items, nextCursor }` with `Cache-Control: no-store`.
Each item includes `monthlyMaintenance`, which is null until an amount is set.
Community writes and `POST /api/auth/logout` (whenever a `__Host-Society` session cookie is present)
require `X-Session-Tag` matching `/api/auth/session` alongside `X-CSRF`, and community GET routes
reject any supplied mismatched `X-Session-Tag` with `401 Unauthorized`, so stale tabs cannot read
data, submit drafts, or revoke a replacement account after another tab signs out or switches accounts.
A logout request with a missing or mismatched tag returns `401 Unauthorized` without revoking the
active session or deleting its cookie. During rollout, browsers holding a pre-upgrade bundle send
only `X-CSRF` on logout and receive `401` while their session stays intact; include an
old-client/new-server rollout check and instruct users to refresh to load the updated bundle before
retrying sign-out. Apply `migrations/004_owners_rls_plan.sql` and
`migrations/005_owners_unit_key_collation.sql` on databases that already ran 003 to upgrade RLS
policies and pin `unit_key` to `COLLATE "C"` in place without recreating tables.
