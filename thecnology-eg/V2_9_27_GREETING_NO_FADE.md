# v2.9.27 - greeting row never fades out (no empty band)

## Why
v2.9.26 restored the two-row header but still faded the greeting text after 6.5s while
keeping its 31px row. The header then showed an empty band between the logo row and the
promo strip, which reads as a broken gap on the dark background.

## What changed
- `app.js`: the 6.5s fade timer is gone. The greeting is filled by a new
  `fillGreetingRow()` called from `applyPromoBanner()` in the same synchronous pass that
  mounts the banner, so the row is settled before the first paint. It stays visible for as
  long as the promo banner is active, with no timer of any kind.
- Both rows disappear together only when the promo is off in settings (disabled, inactive,
  or outside its date window): the banner is not mounted and the greeting row is cleared in
  the same call, so nothing animates and nothing collapses later.
- `occasions-themes.css`: an empty greeting row now takes no space at all
  (`.occ-greet-strip:empty{display:none;height:0;margin:0;padding:0;border:0}`). Because
  the row is filled or emptied in the same pre-paint pass as the banner, this cannot shift
  the page.

## Verified on the built output, 10 seconds after load
390: stack 91px at y70, greeting 31px at y76 with the message text and opacity 1,
banner 44px at y109, CTA 91x28 at y117, body padding 91px.
1440: greeting 31px at y78, banner 49px at y111, CTA 111x31 at y120, body padding 96px.
Both identical to v2.9.20 and unchanged from v2.9.26.

CLS at 390 and 1440 on / and /products_page, sampled past 10s: no header-attributable
shift. Residual, not from the header: product-grid li 0.0005 (home 390) and 0.0008
(home 1440); the known desktop-only 0.0263 on /products_page 1440 from the catalogue
control panel reflow, unchanged from earlier releases.

Mobile menu opens on all six pages at 390. Tests: 18 pass, 4 known environment failures.

## Untouched
Everything from v2.9.25 and v2.9.26 except the greeting timer: icon guard, catalogue
single-render, rate limiters, LiveChat, Firebase config, Christmas plates, menu binding,
shared skeleton, v2.9.20 header geometry.

## Version
2.9.27, sw cache `technology-store-v11-9-27-greeting`, `?v=2.9.27` on all six pages.
