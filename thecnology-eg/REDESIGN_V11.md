# V11.1 Redesign - full coverage (تصميم جديد لكل الموقع)

Presentation layer only. server/, app.js, admin.js and all other JS are byte-identical to the perf zip: same routes, API, security, 2FA.

Files:
- redesign-tokens.css: brand colours (cobalt from the logo + cyan), dark and light. Used by site and admin.
- redesign.css: home, services, maintenance, header, footer.
- redesign-app.css (new): products page layout (category pill bar on top, toolbar, 4-column grid, sidebar removed), cart drawer, checkout form, order success, order/return tracking, review and stock-alert sheets, product detail modal, compare, dock, toasts.
- redesign-admin.css (new): admin sidebar, top bar, cards, tables, inputs, buttons, modals and side panels for all tabs.
- sw.js: cache name v11-1-redesign, new CSS files in precache.
- Tests: `npm test` runs all 68 tests. mongodb-memory-server was added as a devDependency so the DB tests run without an external MongoDB (first run downloads a mongod binary).
- Rollback: re-upload the original technology-store-perf zip.
