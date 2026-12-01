# v2.9.10 - section share links + QR code

## Section links
- Every catalog section now has its own short page link that opens that section directly:
  - /products/laptops, /products/desktops, /products/monitors, /products/accessories, /products/networking, /products/surveillance, /products/offers
- The server renders each of these URLs with its own title, description and canonical/OG tags, so the WhatsApp/Facebook preview shows the section name (e.g. "لابتوبات - تكنولوجي ستور").
- Unknown slugs (e.g. /products/whatever) still open the normal products page. Old links (?category=..., /c/...) keep working.
- The home-page cards now link to /products/<slug> instead of /products?category=<name>.

## Share dialog with QR code
- One shared dialog (share.js + share.css) used across the whole site: copy link, WhatsApp, Facebook, Telegram, native phone share, and a QR code for the current link with a "download QR as image" button (PNG, 640px).
- The QR encodes the link with ?src=qr so scans can be told apart from other channels.
- Copied links stay clean (no src/utm parameters), same rule as v2.9.9.

## Share/copy control on every page (owner included)
- A round share button in the site header on all pages: home, products, services, maintenance, programs, program details. It shares the current page.
- Home: corner share button on each section card (laptops, desktops, monitors, accessories, networking, surveillance) - shares that section's link.
- Products page: "مشاركة القسم" button next to the filter - shares the currently selected section/offers.
- Services page: share button next to each of the 6 service headings - shares /services#<service-id> so it opens scrolled to that service.
- Maintenance page: share button on "اطلب صيانة" and "تتبع حالة جهازك" - shares /maintenance#request / #track.
- Programs: share button on each program card in the list and on the program details page. The header share button on a program page shares that program, not the generic /programs page.
- All of these work for the owner too; nothing is customer-only.

## Technical
- New files: share.js, share.css, vendor/qrcode/qrcode.min.js (qrcode-generator, MIT, minified ~20KB, no external calls; QR is generated fully offline in the browser).
- server/index.js: SECTION_META map + GET /products/:section route. NOTE: the slug list in server/index.js (SECTION_META) must stay in sync with SECTION_SLUGS in share.js.
- vercel.json: route /products/<slug> -> server/index.js + cache header.
- app.js: readSectionPathLink / resolveSectionPathCategory (deep-link into a section), categoryShareUrl/categoryShareTitle, window.shareCurrentCatalogSection(), shareProduct now opens the TechShare dialog; old v8 share sheet removed.
- programs.js: TechShare on card + detail share buttons; header button updated per program.
- Service worker cache: technology-store-v11-9-10-share-sections-qr.

## Tested
- node --check on all changed JS (app.js, share.js, programs.js, server/index.js).
- QR library round-trip test (encode -> decode with jsQR) on 5 sample URLs: all decode correctly.
- Slug logic (known names + Arabic transliteration fallback) exercised in node.
- Headless-Chrome render test of the share dialog (desktop + mobile widths) with the real share.css/share.js/qrcode.min.js: layout, QR image, copy row, social buttons. Screenshots included in the delivery message.

## Not tested locally
- Full site run: no MongoDB/npm install locally, so the Express server was not started. The /products/:section route and SECTION_META rendering are code-reviewed and syntax-checked but not executed. Verify once after deploy: open https://technology-store-eg.vercel.app/products/laptops and share it on WhatsApp to see the section preview.
