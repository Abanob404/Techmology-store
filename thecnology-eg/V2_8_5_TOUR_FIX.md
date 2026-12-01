# v2.8.5 tour fix
- tour.js: the guided tour auto-started 1.2 s after the visitor's first tap/key anywhere. Tapping a service WhatsApp button or the maintenance button therefore dimmed the page and outlined the maintenance button. Now taps on links, buttons, inputs, cart/sheets do not start it; it still starts on the first tap on empty page area, and the "شرح الموقع" button works as before.
- sw.js: cache name bumped.
