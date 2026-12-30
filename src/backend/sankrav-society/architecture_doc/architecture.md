# Backend boundaries

Domain owns business invariants and stays independent of all other projects.
Application owns use cases and persistence interfaces. Infrastructure implements those interfaces.
Api owns HTTP and assembles the application and infrastructure. Keep business rules out of controllers.

The health probe dispatches a readiness query through Wolverine and checks its ErrorOr result. It has no database dependency.
Add separate dependency checks when the API starts using external services.

## Login

MVC owns the antiforgery bootstrap, session query, local logout and signed-out page. The existing
runtime SDK owns protocol and private receiver endpoints. Its verified callback dispatches OpenSession
through Wolverine. Only a committed admission produces a cookie. Each protected read checks the provider
online and rechecks the local session after the network call. Login confers no apartment access.
`GET /api/auth/session` returns `{ authenticated: true, sessionTag }` (`Cache-Control: no-store`).
`POST /api/auth/logout` requires both `X-CSRF` and a matching `X-Session-Tag` whenever a 43-character
`__Host-Society` cookie is present; a missing or mismatched tag returns `401 Unauthorized` without
revoking the server session or issuing a `Set-Cookie` deletion. Pre-upgrade client bundles that omit
`X-Session-Tag` must refresh before retrying sign-out. Browser tabs serialize cookie-mutating
`/auth/identity/complete` and `/api/auth/logout` requests through the Web Locks API with bounded wait
and request timeouts; environments without Web Locks run without cross-tab lock serialization, leaving
a narrow late `Set-Cookie` deletion ordering risk across concurrent tabs.

EF Core executes parameterized PostgreSQL statements. Admission takes a shared progress lock before
checking blocks and writing the unique issuer/subject link, durable signal and session. Inbox and snapshot
writers take the exclusive lock first, then block affected bindings and revoke sessions before acknowledgement.
Local logout updates just the targeted session. No network operation runs under the progress lock.
An independent snapshot cursor repairs missed deliveries. Pending signals retain their ID across retries.

LoginDatabase is the shared EF Core context. ISessionStore owns the transactional admission operation.
There are no tracked login entities to map. The migration defines each table and the SQL projections
produce read models. Use PostgreSQL 15 or newer for NULLS NOT DISTINCT. A local expiry check is
performed separately before and after the provider round trip so a session expiring during the call
cannot be used. The verifier samples its clock once when the provider answer arrives.

## Communities

Identity verifies the person. Society owns community membership and roles. The request-scoped
authorization filter checks the cookie, write antiforgery token and provider status before
MVC binds any body. It supplies only the verified session hash to community actions. The handler resolves the local link by the same
session hash after the provider call, inside its operation transaction. No external call runs
under a lock. A revoked or expired session cannot establish scope. Neither client IDs nor
Identity claims confer community roles.

Each operation sets actor and target transaction-locally. Discovery reads only the actor's
memberships and roles via an invoker-rights view. Detail and rename specify a single target.
EF maps the directory as a keyless projection. Compiled queries retain no actor, session or
DbContext. Contact data is insert-only for the runtime and never joins the directory.
A tab selects a community by requesting its URL. There is no mutable session-wide selection.

| Request | Authorization and result |
| --- | --- |
| GET /api/communities | Own memberships, ordered by name then UUID. Return id, name and roles. |
| GET /api/communities/{id} | Members receive the same fields plus version and canRename. Missing and inaccessible IDs both yield 404. |
| POST /api/communities | Any verified session can register with requestId, name, address, stateCode, pinCode, contactPhone and contactEmail. Return 201 with current detail on creation or identical replay. |
| PATCH /api/communities/{id} | Administrator for this community only. Accept name and expected version and return updated detail. |

Both writes require the login antiforgery header. Reject malformed fields with 400, invalid
sessions with 401, failed CSRF or missing administrator permission with 403, conflicting
replays or stale versions with 409 and unavailable verification/storage with 503.

Creation takes a shared session lock then a non-key update lock on the actor link to serialize
retries across sessions. The actor/request receipt fingerprints the six normalized fields in
fixed order. A fresh receipt reserves a server-generated UUID. The deferred reference permits
receipt-first insertion. Its transaction ID enables initial inserts only during that transaction.
Community, contact, membership and administrator role commit together. Replay checks current
membership and returns current detail without restoring an old name.

A rename that updates no row returns a version conflict and rolls back.
Rename locks session, membership, ordered roles and community in that order. The application
checks the current role and version before updating the name and incrementing the version.
Membership and role UPDATE column grants allow FOR SHARE, with RLS denying actual updates.
Keep this order for future membership operations. Neither community operation takes the login
progress lock. Future flat keys and policies must include the community.

See the [community performance measurements](community-performance.md) for query selection and workload limitations.

### Flat ownership

Creation optionally accepts up to 100 owners with unitNumber, ownerName, mobile and optional email.
An empty list preserves the original receipt fingerprint. Otherwise the ordered normalized rows and
registration share one fingerprint. The new administrator writes the register before the same commit.
POST /api/communities/{id}/owners accepts requestId and 1–100 rows. It follows the rename lock order,
checks current administrator access before replay, and returns 200 with community detail.
The batch receipt belongs to the actor and target community. A reused key with different data or an
already registered unit returns 409. Validation and unit conflicts identify fields by zero-based row.

The register is independent of login accounts. Exact normalized contacts can own multiple units.
A shared phone alone never links contacts. Unit keys use trimmed invariant uppercase within the
community. Ownership links reference both records within that community. The runtime has only
read and insert grants under administrator and transaction-target RLS. No owner details appear
in the directory, and no notifications or login privileges are issued.

GET /api/communities/{id}/owners rechecks the session and scopes actor and target in a read
transaction. Missing communities and non-members receive 404. Members without the local
Administrator role receive 403 (Community.Denied). It returns a paged `{ totalCount, filteredCount,
items, nextCursor }` response bounded to 100 rows per page (`limit`, where 0 returns the counts without any resident row,
`after` unit-key cursor,
optional escaped `q` search up to 120 chars) using a materialized unit/ownership slice before
joining owner contacts by `(community, id)` under forced RLS. `unit_key` uses `COLLATE "C"`
(migration `005_owners_unit_key_collation.sql`) so keyset ordering, primary-key index comparisons,
and ordinal uniqueness match across locales. Filtered searches scan the community's flats in
`O(flats)` per request, which is designed for residential communities up to low-thousands of flats;
if communities scale beyond that, skip counts after page 1 or add `pg_trgm` GIN indexes. Ingress
and proxies must scrub query strings on `/api/communities/*/owners` from access logs. Only this
non-cacheable register response includes owner contacts. Directory and community detail remain
independent of the register. Community writes and session logout require `X-Session-Tag` matching
`/api/auth/session` alongside `X-CSRF`, and community GET endpoints reject any supplied mismatched
`X-Session-Tag` with `401 Unauthorized` so a stale tab cannot render another account's data, submit
drafts, or revoke a replacement account cookie.

### Monthly maintenance

Each unit holds one nullable rupee amount with at most two decimals. Null means not set. This is the amount
a flat is expected to pay each month. It creates no charge, due date or payment. The runtime may update only
this column on units, under the same administrator and transaction-target RLS as the register.

| Request | Result |
| --- | --- |
| PUT /api/communities/{id}/maintenance | Takes an amount and sets it on every unit without one. Returns filledCount, keptCount for every unit whose amount differs, and the first 500 of those in kept. |
| PUT /api/communities/{id}/units/maintenance | Takes unitNumber and amount and sets one unit. A null amount clears it. An omitted amount is rejected. Returns the stored number and amount. |

Both follow the rename lock order and check the current administrator role under the locks. A fill never
overwrites an amount, so repeating it is safe and needs no receipt. The last write to a single unit wins.
Units added later start without an amount. Invalid input returns 400 `Community.InvalidMaintenance` with the
field names. An unknown unit returns 404 `Community.UnitMissing`, which clients must tell apart from the
404 `Community.Missing` for lost access. The unit number travels in the body because it can contain slashes.
