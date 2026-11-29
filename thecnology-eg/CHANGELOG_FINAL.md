# Final fixes
- admin.js: visitors table (loadUniqueVisitors) now escapes device, referrer, location, ip, utmSource in text and title="" attributes.
- admin.js: legacy renderAnalyticsData escapes page names and product titles (top views, top orders, page visits); counts forced to numbers.
- tests/security/r8-admin-analytics-xss.test.js: new regression test (fails on previous version, passes now).
- UI review (store desktop/mobile, products page mobile, admin desktop/mobile): no horizontal overflow, no JS errors, RTL layout fine. No visual changes made.
