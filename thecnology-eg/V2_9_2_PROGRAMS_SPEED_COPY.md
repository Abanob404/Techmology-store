# v2.9.2: programs speed + copy fixes
- Programs list and detail: images now served as WebP in the right size (240/480/960/full) with srcset, width/height, lazy loading (first image eager + high priority), skeleton height to stop layout shift, /api/programs fetch started from the page head.
- Image URLs go through imgVariant() in programs.js. Images uploaded from admin (Cloudinary) are resized with f_auto,q_auto,w_N.
- Admin programs upload now compresses on the device first (WebP, max 1600px), the same step product images use.
- Copy: maintenance.html/js ("بتتم", "ما اخترتش"), services.html (Power Supply wording).
- sw.js cache: technology-store-v11-9-2-programs-speed-copy. vercel.json: 7-day cache for /assets/programs.
