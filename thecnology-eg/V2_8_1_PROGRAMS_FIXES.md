# v2.8.1

- Routing: /programs and /programs/<slug> are now served by server/index.js (same way as /products and /p/...), not by static-file routes. vercel.json: routes point to server/index.js and the Node build has includeFiles ["*.html"] so programs.html and program.html ship inside the function.
- Trial login: "trialUsername" and "trialPassword" per program (admin editor), shown on the public page. They are public by design: use a demo account only.
- Offer: numeric price + old price (struck through), discount % calculated automatically, offer badge label, optional end date with live countdown. After the end date the old price, badge and coupon hide by themselves.
- Discount code: code, percent, note. Shown with a copy button and appended to the WhatsApp message. (It is shown to the customer; it is not validated by a checkout, sales still go through WhatsApp.)
- Marketing points: up to 8 short chips (support, free updates, ...).
- Downloads per platform: Windows, Android, macOS, Linux, iPhone, Web. Each with its own https link. Button -> /api/programs/<slug>/download?p=<platform> -> 302 to the link. The old single download link still works as Windows.
- Tests: tests/programs.test.js extended. Full suite 72/72.
