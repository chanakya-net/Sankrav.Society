# Sankrav Society

The starter runs an ASP.NET Core API and an Angular app independently. The API health probe dispatches a Wolverine message.
The web app previews the Society brand and shared appearance controls. Neither requires a database to start.

## Start locally

Install the SDK specified in [global.json](src/backend/global.json), Node from [.nvmrc](src/frontend/sankrav-society/.nvmrc)
and Bun from the [workspace manifest](src/frontend/package.json). Run each block in its own terminal from the repository root.

```sh
cd src/backend
dotnet run --project sankrav-society/Sankrav.Society.Api --urls http://localhost:5080
```

```sh
cd src/frontend
bun install --frozen-lockfile
bun run start
```

Open [the app](http://localhost:4200) and [the API health probe](http://localhost:5080/health).

## Development

- [Backend and tests](src/backend/sankrav-society/README.md) and [shared libraries](src/backend/shared/README.md)
- [Frontend and tests](src/frontend/sankrav-society/README.md) and [shared packages](src/frontend/shared/README.md)
- [Repository conventions](AGENTS.md), [maintainability rules](.agents/rules/maintainability.md) and [review rules](.agents/rules/review.md)

For optional local PostgreSQL, copy `src/docker/.env.example` to `src/docker/.env`, set a local password,
then run `docker compose up -d --wait` from `src/docker`. Run `docker compose down` there to stop it and retain the data.
Database access and migrations are future work.

## License

[GNU Affero General Public License, version 3 only](LICENSE) (AGPL-3.0-only).

## Identity delivery operations

Use the [verified Identity package set](eng/identity-packages.md) for local testing. Apply src/backend/migrations/003_signal_retries.sql as migration owner after 002 and before starting updated workers.
Keep the additive schema during application rollback. Older workers may not respect parking. Pause delivery before rollback and verify pending IDs and due times before resuming.

Signal and review submissions can return 429 or 503. Keep the same ID and payload, observe Retry-After and leave protected operations pending. Credential refusals can be transient. Investigate repeated 401 or 403 responses before retrying. Twelve unsuccessful background attempts park the work.

Run `psql -X -f eng/check-identity-retries.sql` each minute against this product database under a monitoring role with read access. Route nonzero exits to the product on-call. Inspect `society_login.signals` for `parked` using a restricted operator connection. Check credentials, product registration and Identity capacity, reconcile any uncertain commit, and respect the last server delay. Record the incident and intended item. After correcting the cause, run `psql -X -v signal_id=UUID -f eng/resume-identity-signal.sql` under the maintenance role. Expect one returned ID. Verify a matching committed receipt and no pending duplicates. Never manually mark the work committed.
