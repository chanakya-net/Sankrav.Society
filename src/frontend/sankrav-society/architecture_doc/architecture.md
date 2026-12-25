# Web boundaries

The standalone root hosts routed features. Register global providers in app.config.ts.
Keep services, guards and translations in core, lazy business areas in features and
app-local reusable components in shared. Use signals for component state and NgRx for shared state.
Move reusable contracts and primitives to the workspace packages when they have cross-app consumers.
