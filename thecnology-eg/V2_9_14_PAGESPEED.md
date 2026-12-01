# v2.9.14 — PageSpeed fixes (LCP, CLS, CSS/JS weight, logo, fonts, heading order)

Source: the two PageSpeed Insights reports for `/products` the user sent on 2026-12-01
(desktop 84, mobile 79).

## What changed

1. **One stylesheet instead of nine (render blocking).**
   `bundle-catalog.min.css`, `bundle-services.min.css`, `bundle-maintenance.min.css`,
   `bundle-programs.min.css` are built from the existing files in the same cascade order each page
   already used (`fonts/fonts.css`, `style.css`, `theme.css`, `occasions-themes.css`, `tour.css`,
   then the page's own extras and the redesign/share files). Nothing is reordered, so the design is
   unchanged; the browser now makes one blocking CSS request instead of 9–10.
   Regenerate with `node scripts/build-assets.js` (needs `npm i terser clean-css`).

2. **Minified JavaScript.** `app.min.js`, `share.min.js`, `tour.min.js`, `merch-ranking.min.js`,
   `occasions-themes.min.js`, `maintenance.min.js`, `programs.min.js` are terser output of the
   source files. The sources stay in the repo; pages load the `.min.js` copies.
   app.js 222 KB → 169 KB (58 KB → 44 KB gzipped).

3. **Catalog request starts during HTML parse.** A small inline script in `<head>` opens
   `/api/products` immediately (`window.__techProductsPrefetch`) and `fetchProducts()` in app.js
   uses that promise, so the catalog no longer waits for app.js to download and execute before the
   request begins. Falls back to a normal fetch if the prefetch is missing or failed.

4. **Product grid keeps its height from first paint.** `products_page.html` now ships the same
   skeleton cards app.js used to inject, so the grid has real height before JS runs (CLS).

5. **Server preload matches the real LCP image.** `server/index.js` preloaded
   `w_220,h_220,c_fit,q_auto` while the card image is `w_400,h_400,c_fit,q_auto:good` — a different
   URL, so the preload was thrown away. It now preloads the exact URL app.js requests.

6. **Logo.** `logo.webp` re-encoded from 600×180 / 43.9 KB to 400×120 / 19.1 KB (still 2× the
   largest on-page size, 213 px). Aspect ratio unchanged, so the existing width/height attributes
   still describe it.

7. **Icon font.** `MaterialSymbolsOutlined.woff2` is preloaded (it was only discovered after the
   blocking CSS parsed). Font Awesome's 150 KB solid webfont preload is gone; the Font Awesome CSS
   stays async as before (the home hero still uses its icons).

8. **Heading order.** Footer column titles were `<h4>` directly under `<h2>`; they are `<h3>` now.
   This is the one accessibility finding in both reports (98 → 100).

9. Footer contact/social icons on all six pages and in the share sheet are inline SVG instead of
   Font Awesome glyphs (same look, no dependency on the icon CSS for those).

10. `sw.js` cache name bumped to `v11-9-14-pagespeed`, app shell lists the bundle and the `.min.js` files.

## Measured

Lighthouse 12, same local static server + the real catalog JSON (368 products) for before and after,
simulated mobile throttling and the desktop preset:

| | mobile before | mobile after | desktop before | desktop after |
|---|---|---|---|---|
| Performance | 63 | **81** | 99 | **100** |
| FCP | 2.0 s | 1.7 s | 0.5 s | 0.3 s |
| LCP | 5.2 s | **3.6 s** | 0.9 s | 0.7 s |
| TBT | 650 ms | 360 ms | 10 ms | 30 ms |
| CLS | 0.002 | 0 | 0.055 | 0.035 |
| Accessibility | 98 | **100** | 98 | **100** |
| Render-blocking | 9 files | 1 file | 9 files | 1 file |

The live PageSpeed reports the user sent: mobile 79, desktop 84.

## Not tested

- The real Express/Vercel deployment and the real MongoDB data (the local run uses a saved copy of
  `/api/products` and `/api/settings`).
- "Reduce unused CSS/JS" is not solved: the bundle is still the whole stylesheet set, minified and
  combined. Pruning per-page unused rules is a separate job.
- Real-device testing; the numbers above are Lighthouse simulations.
