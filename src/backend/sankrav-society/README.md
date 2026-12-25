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
