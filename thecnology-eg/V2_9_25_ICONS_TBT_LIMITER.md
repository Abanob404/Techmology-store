# v2.9.25 — clean console, one render instead of two, machine traffic off the user limiter

## 1. The icon guard's false warnings (best-practices 93 -> 100)

`icons-guard.min.js` reported `fa-whatsapp`, `fa-facebook-f` and `fa-microchip` as "not in the
subset" on every page. None of them was missing: `vendor/fontawesome/icons.json` lists all three and
the shipped `fa-brands-400-subset.woff2` contains U+F232 and U+F39E (verified against the built
cmap).

The guard was drawing each glyph on a canvas and comparing its width to an undefined codepoint. Two
things made that lie: the brand buttons are `display:none`, so the brand face is never loaded for
them, and the Font Awesome stylesheet is applied asynchronously (`media="print"` + `onload`), so at
`DOMContentLoaded` every icon has an empty `::before` and the guard treated "blank" as "missing".

`tools/build-icons.py` now generates a guard that embeds the Font Awesome manifest (name ->
codepoint, produced by `build_fa()` from the stylesheet and verified against the font it just
wrote) and reports only a name the build never included. The canvas probe and the blank-content
branch are gone. Regenerated with the same generator, so a future `python3 tools/build-icons.py`
produces the same guard.

Verified: 0 console errors on all six pages (/, /products_page, /services, /maintenance, /programs,
/program). Lighthouse best-practices 100 on /products_page and / (was 93/96).

## 2. TBT: the catalogue was rendered twice

`catalog-core.js` (v2.9.23) painted the first page, then `app.js` rendered the same 16 cards again.
Measured on the page: two full grid replacements, and `app.min.js`'s rebuild was one of the long
tasks (235 ms + 185 ms in the trace).

`catalog-core.js` now records the ids it painted (`window.__earlyIds`) and `app.js` adopts that
render instead of rebuilding it, but only when all of these hold: same ids in the same order, no
append, the grid really holds product cards, and the admin has not turned off wishlist or compare
(the early render runs before settings arrive and always draws those buttons).

Verified by counting grid mutations during a throttled load: **2 grid renders before, 1 after**
(skeleton -> cards; the second card render is gone).

What is still long, from the same trace: `catalog-core.min.js`'s single 16-card render (639-758 ms),
`tour.min.js` (247-296 ms) and the page's own inline work. Splitting the card render into chunks
would not help much - TBT charges every task's time over 50 ms, so two 300 ms chunks block almost as
much as one 600 ms chunk. The honest fix for that number is a cheaper card (the repeated inline
SVGs are ~25 KB of the ~96 KB the grid parses) or rendering fewer cards before first paint, and both
change markup, so they are not in this release.

My local harness TBT is 1200-1440 ms across runs and is not comparable to production's 1102 ms
(different machine, local server, no CDN); the change I can stand behind is the duplicate render,
and that is measured directly.

## 3. CSP reports and analytics beacons were being rate-limited

`/api/csp-report` and `/api/analytics/track` shared `publicWriteLimiter` (40 requests/min per IP).
They are machine traffic: a page with a bad CSP rule sends one report per violation, and a visitor
browsing several pages sends several beacons a minute. So reports were dropped and beacons were
lost. (Reproduced while testing: six sequential page loads from one address tripped 429s on the
live site.)

Each now has its own budget, still per IP and still capped:

| route | before | after |
|---|---|---|
| `/api/csp-report` | 40/min (`public-write`) | 300/min (`csp-report`) |
| `/api/analytics/track` | 40/min (`public-write`) | 240/min (`analytics-track`) |

`publicWriteLimiter` still guards checkout quotes, coupon validation, reviews, stock alerts,
availability, push subscriptions - the routes where a low cap is the point. Nothing else changed in
the limiter itself: same store, same fail-open behaviour, same headers.

## Measured (Lighthouse 12 mobile, local server with gzip, real APIs proxied from production)

| page | perf | a11y | best-practices | SEO | FCP | LCP | TBT | CLS |
|---|---|---|---|---|---|---|---|---|
| /products_page | 56 | 100 | **100** | 100 | 1.8 s | 4.9 s | 1270 ms | 0 |
| / | 65 | 100 | **100** | 100 | 1.7 s | 3.7 s | 1250 ms | 0 |

Best-practices was 93/96 before (console errors); the only remaining non-100 audit on some runs is
`font-size` ("doesn't use legible font sizes"), which is about the 9-10px card badges and CTA - a
design call, not a defect.

CLS 0 on both pages, mobile menu opens on all six pages at 390, strip and CTA unchanged.

## Also

- `sw.js` cache `v11-9-25-icons-tbt`; `?v=2.9.25`; bundles rebuilt.
- Everything from v2.9.20 through v2.9.24 intact.
- Tests: only the four environment failures that also fail on a clean checkout.
