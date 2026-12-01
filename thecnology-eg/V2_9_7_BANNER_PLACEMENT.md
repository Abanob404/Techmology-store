# v2.9.7 - banner, greeting and particle placement (all public pages)
- Banner now lives inside the fixed site header on every page (home, products, services, maintenance, programs, program detail): same spot, full container width, never between sections. Page content is pushed down by the measured height (--promo-h); the mobile category rail follows.
- Greeting is a slim strip in the same header stack (above the banner), takes its own space, auto-collapses after ~6.5s. It cannot cover anything.
- Falling pieces moved behind page content (z-index -1, pointer-events none).
- maintenance.html was missing occasions-themes.css/js, so it used the old unthemed code path. Added.
- Service worker cache bumped (v11-9-7).
