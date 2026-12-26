# Society web

Use the Node release in .nvmrc. Run from src/frontend with the Bun release in package.json.

```sh
bun install --frozen-lockfile
bun run lint
bun run build
bun run test
bun run start
```

The tests use Angular's Vitest builder. See [architecture](architecture_doc/architecture.md).

## Appearance

The app loads the theme bootstrap before Angular, then uses the shared theme service and toggle.
The storage keys belong to Society. Keep the startup palette colours and token definitions synchronized.
The public directory holds the product logos, favicons, install icons and web manifest.

Run the browser check from src/frontend.

```sh
bun run playwright install chromium --only-shell
bun run test:appearance
```

Browser tabs use the apartment artwork in `public/icons/install-icon.svg`. Keep `public/favicon.svg` identical
and export the PNG and ICO fallbacks from that artwork when refreshing the brand kit.

## Login and communities

Serve the Angular build and the Society API at one HTTPS origin. Route `/api/auth/*`, `/auth/identity/*`,
and `/api/communities` (plus descendants, including `/api/communities/{id}/owners`) to Kestrel and use
the Angular fallback for `/sign-in` and `/app/**`.
The standalone development server has no Identity binding. Browser tests intercept the endpoints locally.
Run `bun run test --coverage` from `src/frontend` for the Angular application and shared UI coverage gates (94% across lines, branches, statements and functions).
