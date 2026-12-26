# Web boundaries

The standalone root hosts routed features. Register global providers in app.config.ts.
Keep services, guards and translations in core, lazy business areas in features and
app-local reusable components in shared. Use signals for component state and NgRx for shared state.
Move reusable contracts and primitives to the workspace packages when they have cross-app consumers.

The login service keeps only the session state in NgRx. A short-lived proof belongs to the initiating
tab and is removed before completion. Credentials stay with Identity. Angular reads a server-verified
session for the protected confirmation route. Sign-out revokes only the Society cookie session.
