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
- Registration contact details remain strictly in-memory for the active form and are cleared on
  success, cancel, or sign-out.
- Administrator rename loads lazily on demand (`@defer`), binds writes to the originating
  community ID and version, and recovers from 409 conflicts and permission changes.

See [community performance measurements](community-performance.md) for bundle sizes, benchmark comparisons, and the selected callback-return prefetch policy.
