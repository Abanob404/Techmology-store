# v2.9.9 - short named share links
- Product links are now plain English/ASCII: `/p/jbl-tune-510bt`. Before, Arabic titles produced long %D8%B3... links. Some apps do not turn those into a clickable link, so they ended up as a Google search. Arabic-only titles are transliterated (`/p/haswb-mhmwl`).
- If two products get the same name, the SKU is added (`/p/jbl-tune-510bt/SKU123`) so the right product opens.
- Old product links (Arabic title, old short code, id) still open.
- Programs and websites: links were already short (`/programs/technology-pos`). Added a "share link" button on the program page, and the page now carries its own name, description and image for the WhatsApp/Facebook preview.
- 404 review: `/api/csp-report`, `/api/analytics/track|event|visitor` are POST-only endpoints and exist. The 404s came from a HEAD probe, not from the site. No change.
- Service worker cache: technology-store-v11-9-9-share-links.
- CSP report-only policy: added the hash of the inline script in programs.html (it was missing, so the browser reported a violation).
- Share dialog (products): copy link, WhatsApp, Telegram and phone share now send only the link, no name or price text. Tracking uses one short parameter (?src=whatsapp) on the social buttons; the copied link has no parameters at all.
