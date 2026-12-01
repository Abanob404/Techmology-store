# Security + speed audit (v2.8.2 -> v2.8.3)

Fixed in this package:
1. Public reviews API (/api/reviews/:productId) returned the whole database record: admin username (moderatedBy), verifiedOrderNumber, raw originalComment, flags. Now returns only name, rating, verified badge, date, comment, store reply. An invalid product id now returns an empty list instead of a 500.
2. Icon font: MaterialSymbolsOutlined.woff2 was 1.14 MB (all 4,300 icons). Now 76 KB with the 352 icon names found in the code. The full font is kept as fonts/MaterialSymbols/MaterialSymbolsOutlined-full.woff2.bak. If an icon ever shows as plain text, restore it (rename to .woff2).
3. logo.webp 245 KB -> 44 KB (600px wide, shown at 120-200px).
4. tests/programs.test.js updated for the 5 seeded programs. Full suite: 72/72 pass (with a local in-memory Mongo).

Not changed, needs your decision: see the report message.
