# v2.9.11
- Fix: programs.html and program.html did not load share.css, so the share dialog showed unstyled at the page bottom. Added the link there. share.js now also loads share.css itself if a page lacks it.
- Speed: the QR library is no longer loaded in the page head on any page (it loaded blocking before). share.js loads it when idle / on first share.
- Programs page: smaller card images (360/480/720), /api/programs is cacheable for 60s at the edge (stale-while-revalidate), browser no longer forces no-store.
- sw.js cache name bumped; share.css added to app shell.
