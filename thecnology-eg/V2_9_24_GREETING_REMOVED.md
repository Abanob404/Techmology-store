# v2.9.24 — the seasonal greeting is gone

He reported the banner looking broken right after v2.9.23 deployed. He was right, and it was mine.

## What was wrong

The seasonal greeting pill (the «🎅🎄 كريسماس سعيد وكل سنة وأنتم طيبين ❤️» message) was introduced
in v2.9.21 as a layout-shift fix: it had to stop pushing the page down when it appeared and when it
was removed 7 s later, so it was made a fixed-position pill. On production that pill measured:

- desktop 1440: fixed at x288 y65 w288 h35, i.e. **on top of the promo strip** (strip y72-124) and
  over the «اطلب دلوقتي» CTA.
- mobile 390: fixed at x-237 y725, 288 px wide starting 237 px off the left edge, so only a sliver
  was on screen.

It also duplicated the strip's own message. Both are gone.

## What changed

- `app.js`: the block that created `#seasonalGreeting` is deleted, and its `?.remove()` line with it.
  `applySeasonalEffect()` now only spawns the falling decoration (snow), which is fixed-position and
  has never affected layout.
- `theme.css` (3 rules) and `occasions-themes.css` (8 rules): every `.seasonal-greeting` rule is
  removed, including the `.occ-greet-strip` variants added in v2.9.21. No other selector shared those
  rules, so nothing else lost styling.
- The promo strip is now the only greeting. Nothing was put in its place.
- The admin occasion editor still has its own preview pill (`occ-fx-msg`, styled by
  `occasions-admin.css`, inside the admin page only). It is not the storefront element and I left it
  alone — but the `seasonalMessage` field it previews no longer reaches the storefront, so it is
  dead data now. Worth deciding whether to drop that field from the admin.

## Verified on the built output

At 390 and at 1440, on `/` and `/products_page`, after 9 s (past the old 6.5 s / 7.2 s timers):

| | 390 / | 390 /products_page | 1440 / | 1440 /products_page |
|---|---|---|---|---|
| `.seasonal-greeting` in the DOM | 0 | 0 | 0 | 0 |
| strip height | 52 | 52 | 52 | 52 |
| banner height | 44 | 44 | 44 | 44 |
| `body` padding / `--promo-h` | 52px | 52px | 52px | 52px |
| CTA box (w x h) | 91x28 | 91x28 | 111x31 | 111x31 |
| element at the CTA's centre | the CTA | the CTA | the CTA | the CTA |
| CLS | 0 | 0 | 0 | 0.0281 |

The reserved strip height and the CTA are exactly as v2.9.23 left them, and nothing covers the strip
or the CTA at either width. Screenshots checked at both widths.

Lighthouse 12 mobile, local server with gzip and real APIs proxied from production:
`/products_page` perf 59, FCP 1.9 s, LCP 3.7 s, **CLS 0**; `/` perf 64, FCP 1.7 s, LCP 3.7 s,
**CLS 0**. Mobile menu opens on all six pages at 390.

## The one number that is not zero, and it is not mine

At 1440 on `/products_page` a 0.0281 shift remains. I measured the same page on the live v2.9.23 and
it shifts identically (0.0281 at ~6.5 s), so it predates this release and has nothing to do with the
greeting: `#mobileCategoryFilters` gains more chips after load and wraps to a second row, so the
category rail grows 162 -> 214 px and pushes the catalogue down. At 390 (what Lighthouse and PSI
measure) it is zero. Fixing it means changing the desktop rail to a single scrollable row or
reserving two rows of height — a design decision, not a bug fix, so I left it.

## Anything else in the header area

- The christmas decor SVG sits behind the «اطلب دلوقتي» button on mobile and a sliver of it shows
  under the button's lower edge (it is clipped by the strip's fixed 44 px height). Cosmetic, present
  since v2.9.21's fixed strip height, not caused by this release. Moving the decor to the opposite
  edge or shrinking it to 28 px clears it — one line, but it is a look change so it is his call.
- The icons guard still logs `fa-whatsapp` / `fa-facebook-f` as "not in the subset" on every page.
  The brands font does contain both codepoints (verified in v2.9.21 against the built cmap), so this
  is the guard's manifest (`fonts/.../icons.json`) not being updated, not a missing glyph. It is a
  console warning only.

## Also in this release

- `sw.js` cache `v11-9-24-greeting`; `?v=2.9.24` everywhere; bundles rebuilt (`bundle-catalog` 266 KB
  raw, 2.2 KB smaller without the greeting rules).
- Everything from v2.9.20 through v2.9.23 untouched: menu binding in source, reserved promo height,
  fixed banner height, shared skeleton, brands subset, logo as the settings logo from the HTML,
  settings prefetch, catalog-core first paint.
- Tests: only the four environment failures that also fail on a clean checkout.
