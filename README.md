# Sankrav Society

The starter runs an ASP.NET Core API and an Angular app independently. The API health probe dispatches a Wolverine message.
The web app previews the Society brand and shared appearance controls. Neither requires a database to start.

## Start locally

Install the SDK specified in [global.json](src/backend/global.json), Node from [.nvmrc](src/frontend/sankrav-society/.nvmrc)
and Bun from the [workspace manifest](src/frontend/package.json). Run each block in its own terminal from the repository root.

```sh
python3 eng/bootstrap-packages.py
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

## Local Docker stack

Use `src/docker` with a running local Sankrav Identity installation, its development CA in
`~/.local/share/sankrav/identity`, and the Identity clients and receivers networks.
Run `./prepare-local.sh` only once. It refuses to overwrite existing keys.

```sh
python3 eng/bootstrap-packages.py
cd src/docker
./prepare-local.sh
docker compose build
docker compose up -d
```

The **sankrav-society** project serves [Sankrav Society](https://society.sankrav.test/sign-in).
On the shared local HAProxy router, route only SNI `society.sankrav.test` to the same DNS name on port 443
over the Identity clients network. Keep the receiver private. Use the Sankrav launcher in Brave
for local DNS and certificate trust. Check `/health` for dispatch readiness. Login also needs the
local Identity operator to approve `~/.local/share/sankrav/society/server.json` and activate the
Society web binding. Before approval, record the web container's Identity clients address
as `SOCIETY_PUBLIC_IP` and the receiver's Identity receivers address as `SOCIETY_RECEIVER_IP`
in `src/docker/.env`. Run `docker compose up -d` again to keep those addresses on recreation.
The [backend guide](src/backend/sankrav-society/README.md) describes the endpoints.
Renew local TLS certificates before 30 days and coordinate any workload fingerprint changes with Identity.
Preserve the protection key, database credentials and volumes across rebuilds.

The PostgreSQL entrypoint applies the migrations and restricted grants only on first initialization.
Apply later migrations separately. Use `docker compose down` to stop services while keeping volumes.
For the original standalone PostgreSQL setup, stop any old standalone container before switching,
copy `src/docker/.env.example` to `src/docker/.env`, set a local password and use
`docker compose -f docker-compose.database.yml up -d --wait` in `src/docker`. It retains the original volume.

## License

[GNU Affero General Public License, version 3 only](LICENSE) (AGPL-3.0-only).

## Identity delivery operations

Use the [verified Identity package set](eng/identity-packages.md) for local testing. Apply src/backend/migrations/003_signal_retries.sql as migration owner after 002 and before starting updated workers.
Keep the additive schema during application rollback. Older workers may not respect parking. Pause delivery before rollback and verify pending IDs and due times before resuming.

Signal and review submissions can return 429 or 503. Keep the same ID and payload, observe Retry-After and leave protected operations pending. Credential refusals can be transient. Investigate repeated 401 or 403 responses before retrying. Twelve unsuccessful background attempts park the work.

Run `psql -X -f eng/check-identity-retries.sql` each minute against this product database under a monitoring role with read access. Route nonzero exits to the product on-call. Inspect `society_login.signals` for `parked` using a restricted operator connection. Check credentials, product registration and Identity capacity, reconcile any uncertain commit, and respect the last server delay. Record the incident and intended item. After correcting the cause, run `psql -X -v signal_id=UUID -f eng/resume-identity-signal.sql` under the maintenance role. Expect one returned ID. Verify a matching committed receipt and no pending duplicates. Never manually mark the work committed.
