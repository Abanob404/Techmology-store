#!/usr/bin/env python3
"""v2.9.14 page edits: one CSS bundle per page, minified scripts, inline catalog prefetch,
footer heading order, product-grid skeleton reserved in HTML."""
import re, pathlib, sys

ROOT = pathlib.Path('/tmp/build')
PAGES = {
    'index.html': 'catalog',
    'products_page.html': 'catalog',
    'services.html': 'services',
    'maintenance.html': 'maintenance',
    'programs.html': 'programs',
    'program.html': 'programs',
}

PREFETCH = """    <script>
        /* v2.9.14: start the catalog request during HTML parse instead of waiting for app.js to download. */
        window.__techProductsPrefetch = fetch('/api/products').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
    </script>
"""

for page, group in PAGES.items():
    p = ROOT / page
    html = p.read_text(encoding='utf-8')
    before = html

    # 1. collapse every stylesheet link (and the Font Awesome font preload) into one bundle link
    links = re.findall(r'[ \t]*<link[^>]*rel="stylesheet"[^>]*>(?:\s*<noscript>.*?</noscript>)?\n', html)
    if not links:
        print('NO CSS LINKS', page); sys.exit(1)
    first = links[0]
    bundle = f'    <link rel="stylesheet" href="/bundle/{group}.min.css?v=2.9.14">\n'
    html = html.replace(first, bundle + PREFETCH, 1)
    for extra in links[1:]:
        html = html.replace(extra, '', 1)
    # Font Awesome font preload (the CSS is gone now; the font is no longer needed on these pages)
    html = re.sub(r'[ \t]*<link rel="preload" href="/vendor/fontawesome/webfonts/[^"]*"[^>]*>\n', '', html)

    # 2. minified scripts
    for src, out in [('/app.js', '/app.min.js'), ('/share.js', '/share.min.js'),
                     ('merch-ranking.js', 'merch-ranking.min.js'), ('occasions-themes.js', 'occasions-themes.min.js'),
                     ('/occasions-themes.js', '/occasions-themes.min.js'), ('tour.js', 'tour.min.js'),
                     ('maintenance.js', 'maintenance.min.js'), ('/maintenance.js', '/maintenance.min.js'),
                     ('programs.js', 'programs.min.js'), ('/programs.js', '/programs.min.js')]:
        html = html.replace(f'src="{src}"', f'src="{out}"')

    # 3. footer column headings h4 -> h3 (heading order: h1/h2 then h4 skipped a level)
    html = html.replace('<h4 class="text-secondary font-bold mb-2 text-lg">', '<h3 class="text-secondary font-bold mb-2 text-lg">')
    html = re.sub(r'(<h3 class="text-secondary font-bold mb-2 text-lg">[^<]*)</h4>', r'\1</h3>', html)

    p.write_text(html, encoding='utf-8')
    print(page, 'ok', len(before), '->', len(html))
