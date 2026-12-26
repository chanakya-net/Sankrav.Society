# Web boundaries

The standalone root hosts routed features. Register global providers in `app.config.ts`.
Keep services, guards and core translations in `core`, lazy business areas in `features` and
app-local reusable components in `shared`. Use signals for component state and NgRx for shared state.
Move reusable contracts and primitives to the workspace packages when they have cross-app consumers.

## Session and login

The login service (`core/login.ts`) keeps only the session state in NgRx and shares concurrent
session checks across callers. A short-lived proof belongs to the initiating tab and is removed
before completion. Credentials stay with Identity. Sign-out revokes only the Society cookie session
and bumps the session epoch so route-scoped feature state resets immediately.

## Communities

The protected `/app` area is lazy-loaded (`features/communities/communities.routes.ts`) and owns a
route-scoped NgRx SignalStore (`CommunitiesStore`) driven by `rxMethod` and RxJS operators
(`switchMap` for superseded reads, `exhaustMap` for writes). Feature translations, including Indian state and union territory names, load with the
`/app` route. The ordered list of accepted `IN-XX` codes loads with the registration screen.

- `/app` loads memberships once and routes 0 -> `/app/communities/new`, 1 -> `/app/communities/:id`,
  and >1 -> `/app/communities` (reusing the fetched list without a duplicate request).
- `/app/communities/:id` clears previous detail/permissions before switching, cancels in-flight
  reads, normalizes UUID comparisons, and revalidates access on parameter changes and reload.
- Each browser tab selects its own community via the URL with no account-wide default.
- Registration contact details and owner batch rows remain strictly in-memory for the active flow and
  are cleared on success, cancel, discard, or sign-out.
- Apartment creation (`/app/communities/new`) runs as a two-step wizard (Step 1: apartment details with
  Next and Finish; Step 2: reusable owner batch editor up to 100 flats per save). Finishing with no owners
  confirms via dialog before saving community-only (`owners` omitted); going Back preserves entered rows
  and shows Next alone so partial or completed rows are never silently discarded.
- `POST /api/communities` submits apartment details and any normalized owner batch in one request using a
  payload fingerprint that includes normalized rows. Ambiguous transport failures preserve the pending
  request ID and require explicit retry of the same submission or starting fresh.
- Administrator later-entry **Add owners** (`POST /api/communities/{id}/owners`) loads lazily (`@defer`)
  from `/app/communities/:id`, reuses the owner batch editor, stays strictly scoped to the selected
  community (ignoring late results after switching), maps indexed `400 Community.InvalidOwners` and
  `409 Community.UnitExists` field errors back to stable row IDs, and recovers from permission changes.
- Administrator community home reads paged `GET /api/communities/{id}/owners` (`limit`, `after`
  cursor, optional debounced `q` search) returning `{ totalCount, filteredCount, items, nextCursor }`
  (never requested for non-administrators, never stored in browser storage, immediately wiped and
  suspended on non-CSRF 403, cancelled on leaving Home, and cleared on switch, permission change,
  or cross-tab sign-out/account replacement via `BroadcastChannel` + `sessionTag` + `X-Session-Tag`).
- Administrator rename loads lazily on demand (`@defer`), binds writes to the originating
  community ID and version, and recovers from 409 conflicts and permission changes.

See [community performance measurements](community-performance.md) for bundle sizes, benchmark comparisons, and the selected callback-return prefetch policy.
