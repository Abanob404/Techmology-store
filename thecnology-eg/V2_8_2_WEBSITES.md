# v2.8.2 — ready-made websites section filled

Based on v2.8.1. No server logic, API, admin or CSS changes: this release seeds real content for the
"ready-made websites" type and adds the site screenshots as local assets.

## Seeded (created once per database, same mechanism as Technology POS)

| slug | type | price | old price | offer | coupon |
|---|---|---|---|---|---|
| mama-hanan-kitchen | website | 12,000 | 16,000 | عرض الافتتاح (ends 2026-12-31) | MAMA10 -10% |
| technology-store | website | 25,000 | 32,000 | عرض الباقة الكاملة | TECH15 -15% |
| aura-parfumerie | website | 15,000 | 20,000 | عرض البراند | AURA10 -10% |
| danala-parfums | website | 18,000 | 24,000 | عرض البراند المميز | DANALA10 -10% |

Each seed carries: name, tagline, description, 10 features, requirements (what is and is not included),
numeric price + old price + offer label + offer end date (live countdown), coupon code + percent + note,
3 marketing badges, the live demo URL (the "معاينة الموقع" button), a prefilled WhatsApp message, and
3-4 real screenshots.

Screenshots live in /assets/programs/websites/<slug>/ (desktop home, desktop inner page, mobile; JPEG,
max width 1400). Captured from the live sites on 30 Nov 2026 with the cloud browser.

## Behaviour notes

- Offers end 2026-12-31 23:59 (Cairo). After that date the old price, the badge and the coupon hide
  themselves; the new price stays. Change offerEndsAt in the admin to extend.
- Prices are suggestions (see WEBSITE_PRICING_EGP.md). Everything is editable from
  admin > المتجر > البرامج والمواقع: price, old price, offer label/date, coupon, badges, images, texts.
- Seeds are inserted only once. Deleting one from the admin does not bring it back; to re-add, create it
  manually or bump its seedKey.
- sw.js cache name bumped to v11-8-2-websites so clients pick up the new list.

## What was tested / not tested

Tested here:
- node --check server/index.js passes.
- The real programs.html/program.html, programs.css and programs.js were rendered against a local mock of
  the public API built from these exact seeds (same publicProgram() mapping): list page with all 5 cards
  and the three tabs, detail pages for AURA, mama hanan and DANALA (desktop + mobile). Screenshots of those
  pages are attached to the delivery.
- Every /assets/programs/websites/... image referenced by a seed exists in the zip.

Not tested here:
- A real MongoDB run (no database in this environment), so the insert path itself was not executed. It is
  the same code path that already inserted Technology POS in v2.8.
- The deployed Vercel build. Deploy the whole zip and open /programs.
- The admin editor was not re-screenshotted; no admin code changed in this release.
