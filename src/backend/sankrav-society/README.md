# Society backend

Run from src/backend to use the pinned SDK and test runner.

```sh
dotnet build Sankrav.Society.slnx -c Release
dotnet test --solution Sankrav.Society.slnx -c Release --no-build
dotnet run --project sankrav-society/Sankrav.Society.Api --urls http://localhost:5080
```

Unit projects check direct project references. The integration test starts an in-memory API host.
See [architecture](architecture_doc/architecture.md) for dependency rules.

## Wolverine

Development compiles handlers at runtime. Production requires static handlers. From src/backend, generate them before building or publishing for production.

```sh
DOTNET_ENVIRONMENT=Development dotnet run --project sankrav-society/Sankrav.Society.Api --no-launch-profile -c Release -- codegen write
dotnet build Sankrav.Society.slnx -c Release
```

Regenerate after handler changes. Generated code stays out of Git. The health probe exercises in-process dispatch.
Register application validators through assembly scanning. External transports and database connections are not configured.

NuGet.Config maps the Sankrav Identity preview packages to eng/identity. Verify their SHA256SUMS before upgrading.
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
