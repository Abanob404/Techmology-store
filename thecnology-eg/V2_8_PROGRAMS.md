# v2.8 - Programs and ready-made websites

Public
- /programs: cards with tabs (all / programs / ready-made websites). /programs/<slug>: gallery + lightbox, tagline, description, features, YouTube video (click to load, youtube-nocookie), requirements, price, trial text/code, WhatsApp button, direct download button.
- "Programs and websites" link added to the navbar (desktop + mobile) on home, products, services, maintenance.
- Download button points to /api/programs/<slug>/download which answers 302 straight to the file URL pasted in admin, so the browser starts the download with no intermediate page. It counts downloads. The URL is never in the public JSON.

Admin
- New tab "البرامج والمواقع" (store group). Add program / add ready-made website, edit all fields, hide/show, reorder (arrows), delete, images (upload to Cloudinary or paste https link, reorder, delete).
- Permissions mirror products: add_product = create, edit_product = edit/hide/reorder/images, delete_product = delete.
- Links must be https://. Video must be a YouTube link. Images: https:// or /assets/.

Seed
- Technology POS is created once on first load (name, tagline, description, the 10 feature bullets, button texts, trial text "3 days, one device", requirements "Windows", 8 screenshots under /assets/programs/technology-pos/). Download URL, trial code, video, price are EMPTY. Deleting it does not bring it back.

Other
- API: GET /api/programs, /api/programs/:slug, /api/programs/:slug/download; admin: /api/admin/programs (+ /reorder, /:id, /:id/images).
- Programs are included in backup/restore. Sitemap has /programs. vercel.json: routes, cache headers, CSP report-only frame-src for youtube-nocookie. sw.js cache bumped.
- tests/programs.test.js added. tests/security/h5-headers.test.js: Cache-Control count updated (already off by one at v2.7.6) and new pages added to the inline-script hash check.
