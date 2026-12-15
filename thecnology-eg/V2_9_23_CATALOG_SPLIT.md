# v2.9.23 — the catalogue render no longer waits for app.min.js

Option 1 from v2.9.22: the first page of product cards is rendered by a small deferred script that
runs before `app.min.js`, so the grid paints without waiting for the 171 KB bundle.

## What was added

`catalog-core.js` (12.5 KB minified) — deferred, loaded immediately before `app.min.js` on
`products_page.html` only:

- It waits for the catalogue JSON that `<head>` already starts during parse
  (`window.__techProductsPrefetch`), applies the same offer mapping, the same hidden/invalid-image
  filter, the same out-of-stock filter and the same `TechMerch.compare` featured ordering, takes the
  first 16 and renders them with the same card builder.
- The card template and all 25 helpers it needs (`escapeStoreHtml`, `getOptimizedImageUrl`,
  `buildWhatsappUrl`, `socialSettings`, `isWishlisted`, `getPopularityScore`, `applySiteOffers`, …)
  are copied **verbatim** from `app.js` by an extraction script run against app.js, not
  retyped. There is one template and it is the same text.
- It renders only when the grid still holds the shipped skeleton and nothing has been rendered yet,
  so it can never fight the real render or a filter the user set.
- `app.js` is untouched: it still owns the render, the filters, the ranking and the pagination, and
  it re-renders the same 16 cards when it runs.

## Verified

- **Same markup**: the early HTML and `app.js`'s final `#productsGrid` innerHTML were compared after
  whitespace normalisation on the live build. The only difference is the `is-revealed` /
  `data-reveal-bound` class pair that `app.js` adds to every card after rendering (the reveal
  animation), plus DOM serialisation closing tags (`</path>`). Same 16 cards, same order, same
  classes, same offer plates as the main image, same discount badge in the card body.
- **Same final state**: `app.js` re-renders normally afterwards; the grid ends up as it does today.
- **CLS 0** on `/products_page` and `/` (Lighthouse and a CDP layout-shift observer).
- **Mobile menu** opens on all six pages at 390 (`display:none -> flex`, `aria-expanded=true`).
- Screenshot at 390 checked against the v2.9.22 render: banner strip, category pills, filter panel,
  cards, badges and the dock are identical.

## Measured

Lighthouse 12 mobile (`--only-categories=performance`), local static server with gzip, real
`/api/products` and `/api/settings` proxied from production:

| page | build | perf | FCP | LCP | TBT | CLS |
|---|---|---|---|---|---|---|
| /products_page | production v2.9.21 | 52 | 1.4 s | 5.3 s | 2160 ms | 0.008 |
| /products_page | v2.9.22 local | 55 | 1.9 s | 4.9 s | 1370 ms | 0 |
| /products_page | **v2.9.23 local** | **65** | 1.9 s | **3.5 s** | 1330 ms | 0 |
| / | v2.9.23 local | 66 | 1.7 s | 3.7 s | 1090 ms | 0 |

Real network emulation (CDP, 4x CPU / 1.6 Mbps / 150 ms RTT, 390x844), `/products_page`:
- production v2.9.21: LCP 6996 ms (header logo, swapped late)
- v2.9.23: LCP 1256-1484 ms (single candidate, = FCP), CLS 0
- first product card in the DOM: 2906 ms (was 3091 ms with everything inside app.min.js)

## What is still the limit, with the numbers

The split removes the bundle from the render path, but the render still waits for the catalogue
JSON, and that is now the wall:

- `/api/products`: 24 KB transferred, **204 KB decoded**, response ends at 1608 ms under emulation.
- Parsing, mapping and sorting that array under 4x CPU takes roughly 1.3 s, so the first card can
  paint at ~2.9 s at the earliest. `app.min.js` is no longer part of that.

So getting under 3 s from here is a payload question, not a JavaScript one: the catalogue page needs
all 410 products only for client-side search, filters and pagination. Options are a lighter list
endpoint (id, title, price, image, badges) for the first paint, or a `limit` parameter with the full
list fetched after paint. Both change what the page requests from the API, which is why I did not do
them under "do not change the catalogue's data source" — say the word and it is the next release.

## Also in this release

- `sw.js` cache `v11-9-23-catalog`, `catalog-core.min.js` added to the app shell, `?v=2.9.23`.
- `catalog-core.js` added to `scripts/build-assets.js` so it is minified with the rest.
- Everything from v2.9.20, v2.9.21 and v2.9.22 untouched.
- Tests: only the four environment failures that also fail on a clean checkout (merch-ranking,
  c1-mfa, h3, M7).
