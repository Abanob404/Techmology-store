# v2.9.15 - Maintenance form fix
- Bug: loadCatalog() wrote to #techMaintFooterTagline, removed in v2.9.12 (unified footer). The null write threw, the red alert showed, and the category list / form setup after it never ran.
- Fix: maintenance.js uses a null-safe setText() and guards optional lists. Minified files rebuilt, version bumped.
