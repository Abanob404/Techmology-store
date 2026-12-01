# v2.3 — self-hosted fonts + new app icons

Built on top of v2.2. Only CSS, HTML `<head>`s, `sw.js`, `manifest`-adjacent icons,
the CSP strings and static font/image files changed. No server logic, no JS behaviour.

## Fonts (no third-party font CDN any more)

| Before (v2.2) | After (v2.3) |
| --- | --- |
| `fonts.googleapis.com` CSS for Material Symbols (3rd party) | `/fonts/fonts.css` (own domain) |
| `fonts.gstatic.com` Material Symbols woff2 (3rd party) | `/fonts/MaterialSymbols/MaterialSymbolsOutlined.woff2` |
| Cairo 4 × `.ttf` (400/500/600/700), 376 KB total | Cairo **variable** woff2 (200–1000), 3 script subsets, 81 KB total |
| Admin loaded Cairo + Readex Pro from Google | Readex Pro variable woff2 in `/fonts/ReadexPro/` (admin only) |
| Font Awesome: already self-hosted in `/vendor/fontawesome/` | unchanged |

Details:
- `fonts/fonts.css` holds every `@font-face` plus the `.material-symbols-outlined`
  base class (it used to come from the Google CSS, so it had to be copied in).
- Cairo and Readex Pro use `font-display: swap`. The icon font uses
  `font-display: block` so ligature words like `shopping_cart` never flash as text.
- `<link rel="preload" ... as="font">` for the Arabic Cairo subset on every page
  (and Readex Pro Arabic on admin).
- `style.css` / `input.css`: the four Cairo `.ttf` `@font-face` blocks are gone;
  `fonts/Cairo/static/` is deleted. `input.css` keeps a comment so a future
  `npm run build:css` does not reintroduce them.
- Material Symbols stays the **full variable font** (1.14 MB) on purpose: icon
  names come from data at runtime (`${i.icon}`, server `items[].icon`), so a
  subset would silently break any icon added later.
- CSP (both `vercel.json` and `server/index.js`, report-only): removed
  `https://fonts.googleapis.com` from `style-src` and `https://fonts.gstatic.com`
  from `font-src`.
- `vercel.json`: `/fonts/*.woff2` gets `Cache-Control: public, max-age=31536000, immutable`.
- `sw.js`: cache name → `technology-store-v11-3-selfhosted-fonts`; precache now
  includes `fonts/fonts.css`, `Cairo-arabic.woff2` and the real icon files.

## Icons

Source: the 512×512 JPEG the owner sent. Cleaning done:
1. yellow/white dust near the edges removed (the mark has no yellow);
2. black background removed with a soft luminance ramp and un-premultiplied,
   so the glow composites cleanly on light and dark backgrounds;
3. tiny isolated islands dropped; cropped to the artwork (386×317).

Generated (all in the project root, all referenced by the pages and the manifest):
`favicon.ico` (16/32/48), `favicon-16.png`, `favicon-32.png`, `favicon-48.png`,
`favicon-64.png` (transparent), `icon-180.png` (apple-touch), `icon-192.png`,
`icon-512.png`, `icon-512-maskable.png` (68% artwork inside the safe zone).
App icons sit on the site's dark background `#0f1418`, matching
`theme_color`/`background_color` in `manifest.json`.

Before this version `/favicon-32.png`, `/favicon-64.png`, `/icon-180.png`,
`/icon-192.png`, `/icon-512.png` and `/icon-512-maskable.png` were referenced but
missing (404), including in the service-worker precache list.

## Not changed
- Header logo (`logo.webp`) — still the old wordmark file.
- `favicon.svg` — left as it was; nothing references it except the SW precache.

## Known gap (pre-existing, not from this version)
`admin.html` links `maintenance-catalog-admin.css` and `maintenance-catalog-admin.js`;
neither file exists in the project (404 on the live site too).
