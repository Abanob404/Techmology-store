# v2.5 — original lockup logo

Built on top of v2.3. The owner rejected the v2.4 SVG redraw; this version uses the
best original art he has (800×296 JPEG, full lockup: mark + Technology + لخدمات الكمبيوتر
on a dark navy tile). No server or app JS changes.

## Assets
- `logo.webp` — rebuilt from the JPEG, cropped to the artwork (374×282, the dead dark
  margins removed; the glow and the side flare lines are kept). The dark background is
  KEPT on purpose: the glow and the silver text are baked against it, so the logo ships
  as a rounded dark tile (`rounded-xl` on every `<img>`). On the dark theme it blends
  with the header/footer; on the light theme it reads as a deliberate dark chip.
  Same file name, so `og:image` and the schema.org logo pick it up automatically.
- `main-banner.webp` — the full-width art (800×296) padded to 800×400 (2:1) by
  replicating the edge rows, so `.rd-banner`'s `aspect-ratio: 2/1; object-fit: cover`
  no longer crops the sides of the artwork (the old 851×315 banner was being cropped).
- Favicons/PWA icons: unchanged from v2.3 (from his 512px icon), as requested.
- No 2x upscale: the source is 800px wide, so a "2x" asset would invent detail.
  At the header/footer sizes (48–80px tall) it is perfectly sharp; in the hero it is
  displayed around 560–600px wide against an 800px file (mild, same as the old 851px
  banner); on very wide screens it softens slightly — that is the source's limit.

## HTML
- `index.html`, `products_page.html`, `services.html`, `maintenance.html`, `admin.html`:
  `width`/`height` attributes updated to the new aspect (1.326) so there is no layout
  shift, and `rounded-xl` added (inline style on the maintenance footer logo).
- Header logo footprint is now ~63–84px wide (was 200px max), so the nav has more
  room — no wrap risk (v2.4's problem was a 64px-tall, ~270px-wide lockup).

## Service worker
- Cache name → `technology-store-v11-5-original-logo` so returning clients fetch the
  new logo/banner. Precache list unchanged (same file names).

## Admin override (pre-existing)
- If a custom logo was saved in admin settings, `app.js` replaces every
  `img[alt="Technology Store"]` src with it at runtime, overriding this logo until the
  saved setting is cleared. The `rounded-xl` class stays on the `<img>` but the
  `src$="logo.webp"` rules do not apply to the custom image.
