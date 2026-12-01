# v2.8.4 speed pass (on top of v2.8.3)
- app.js: renderProducts no longer rebuilds an identical first page (it ran 3 times on load). JS time of that function in a CPU profile: ~1040 ms -> ~100 ms (4x CPU throttle).
- app.js: money() created a new Intl.NumberFormat on every call; now created once.
- app.js: header logo from settings is requested through Cloudinary resize (w_240) and not re-set if already equal.
- Products still render 16 per page with "load more"; only the first 2-4 images are eager, the rest lazy. Unchanged.
- enhancements.css: shimmer + image icon placeholder on product image box until the photo loads (class img-ready added on load).
- enhancements.css: content-visibility:auto on product cards from the 5th down (skips layout work off-screen, no visual change).
- sw.js: cache name bumped so returning visitors get the new files.
