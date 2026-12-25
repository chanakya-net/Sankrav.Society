# Shared package boundaries

The api package owns client contract types. The ui package owns reusable visual primitives and theme tokens.
The API package exports the Society browser login contracts. The UI package includes the Sankrav controls, fonts, styles and theme service. Export additions through src/index.ts.
Keep feature state, application routing and product-specific workflows in the app.
