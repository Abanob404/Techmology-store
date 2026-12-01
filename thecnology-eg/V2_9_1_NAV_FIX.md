# v2.9.1 - Header nav fix
Bug: services.html had the "Programs and Sites" link hard-coded as active (desktop and mobile menu), so both "Services" and "Programs" were lit on /services.
Fix: services.html only. Programs link is now inactive there; aria-current="page" added to the Services link. Cache name bumped in sw.js.
Checked (headless Chrome, local copy): exactly one active item per page on home, products, services, maintenance, programs, program (desktop and mobile menu markup).
