# v2.9.26 - header stack restored to v2.9.20

## What changed
- Greeting strip row is back above the promo banner on all six pages
  (index, products_page, services, maintenance, programs, program).
  It lives inside the reserved stack container `#occTopStack`, before the banner.
- `occasions-themes.css`: the v2.9.21 single-row block is replaced by a two-row
  reserved strip. `--promo-h` is 91px (mobile) / 96px (desktop), the greeting row
  is a fixed `--greet-h: 31px`, and the banner inner has `min-height: 44px` again.
  The v2.9.21 fixed 44px height cap and the `nowrap`/ellipsis clamp on the banner
  copy are gone, so the banner copy can wrap and the CTA sits beside it.
- Greeting pill styling from v2.9.20 restored verbatim (primary tint background,
  1px primary border, bold).
- `app.js`: the greeting is filled into the reserved row instead of a floating
  layer. It fades out after 6.5s but the row keeps its 31px height, so nothing
  collapses.

## Layout shift
Both rows are reserved in HTML and CSS before any script runs, and the greeting
row never shrinks when its timer ends. CLS measured on the built output at 390
and 1440 on `/` and `/products_page`: no header-attributable shift at any point,
including after the 6.5s fade. Residual shifts are the product grid `li` items
(0.0005 home 390, 0.0008 home 1440) and the known desktop catalogue-controls
reflow on /products_page 1440 (0.0263, reported earlier, not from this change).

## Header geometry vs v2.9.20
390: stack 91px, greeting 31px at y76, banner 44px at y109, CTA 91x28 at x55,
banner text 132x15 at x183 - identical to v2.9.20 (body padding 91 vs 92px, 1px
ResizeObserver rounding).
1440: greeting 31px at y78, banner 49px at y111, CTA 111x31 at x540, text 171x20
at x669 - identical to v2.9.20 within 1px.

## Untouched
LiveChat, Firebase config, Christmas offer plates, menu binding, shared skeleton,
catalog-core early render, icon guard, rate limiters.

## Version
2.9.26, sw cache `technology-store-v11-9-26-icons-tbt`, `?v=2.9.26` on all pages.
