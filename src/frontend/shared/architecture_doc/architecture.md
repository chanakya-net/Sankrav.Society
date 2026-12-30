# Shared package boundaries

The api package owns client contract types. The ui package owns reusable visual primitives and theme tokens.
The API package exports the Society browser login and community contracts (`SocietySession`
with non-secret `sessionTag`, `CommunitySummary`, `CommunityDetail`, `CommunityOwnerInput`,
`CommunityOwnerRecord`, `CommunityOwnersPage`, `ListCommunityOwnersQuery`, `CreateCommunityRequest`,
`AddCommunityOwnersRequest`, `RenameCommunityRequest`, `FillMaintenanceRequest`, `MaintenanceFillResult`,
`KeptMaintenance`, `UnitMaintenance`, `ApiErrorResponse`).
The UI package includes the Sankrav controls, fonts, styles and theme service. Export additions
through `src/index.ts`; keep lightweight startup primitives available via `@sankrav.society/ui/entry`
and defer optional popover overlays so initial routes stay small.
Keep feature state, application routing and product-specific workflows in the app.
