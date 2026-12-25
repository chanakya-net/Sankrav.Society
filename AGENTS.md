# Sankrav Society agent guide

CLAUDE.md and GEMINI.md are symlinks to this guide. Keep the guide and each rule under 12,000 characters.
Run `scripts/agents/check-agent-rules.sh` after changing them.

<!-- CODEGRAPH_START -->
## CodeGraph

If the repository root contains a `.codegraph/` directory, use `codegraph_explore` or
`codegraph explore "<file, symbol or question>"` before searching or reading files to locate or understand code.
Otherwise skip CodeGraph. Indexing is the user's decision.
<!-- CODEGRAPH_END -->

## Project documentation

Read the relevant project's README.md and architecture_doc/architecture.md before changing it.

| Area | Project directory |
| --- | --- |
| API, business logic, persistence and backend tests | src/backend/sankrav-society |
| Shared .NET projects | src/backend/shared |
| Angular app | src/frontend/sankrav-society |
| Web packages | src/frontend/shared |

Keep commands and setup in project READMEs. Document boundaries and invariants in the relevant architecture_doc.
Keep versions in toolchain files and manifests. Update documentation with changes to these contracts.

## Backend

- Run dotnet from src/backend for the pinned SDK and Microsoft.Testing.Platform. Keep package versions in Directory.Packages.props.
- Keep both solutions current. Build in Release and run affected unit and integration suites. Treat analyzer warnings as errors.
- Keep domain rules independent of infrastructure. Put use cases in Application and wire implementations at the API composition root.
- Follow the controller, Wolverine handler, FluentValidation and ErrorOr conventions when adding business operations.
- Use repository abstractions and a unit of work for writes. Use EF configuration classes for mappings.
  Add migrations separately, never rewrite applied migrations or migrate on API startup.
- Scope tenant access to the current operation and enforce database isolation with PostgreSQL RLS for tenant data.
  Never leave tenant settings on pooled connections. Keep secrets, payloads and exception details out of logs and API responses.

## Frontend

- Use Bun from src/frontend with one lockfile. Run lint, production build and unit tests.
- Use standalone Angular components, lazy feature routes, NgRx for shared state and Transloco for UI copy.
- Keep shared contracts in @sankrav.society/api and reusable primitives in @sankrav.society/ui.

## Required rules for every change

@.agents/rules/maintainability.md
@.agents/rules/review.md
