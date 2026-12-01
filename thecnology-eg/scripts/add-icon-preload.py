import pathlib, re
ROOT = pathlib.Path('/tmp/build')
pages = ['index.html', 'products_page.html', 'services.html', 'maintenance.html', 'programs.html', 'program.html']
tag = '    <link rel="preload" href="/fonts/MaterialSymbols/MaterialSymbolsOutlined.woff2" as="font" type="font/woff2" crossorigin>\n'
for page in pages:
    p = ROOT / page
    h = p.read_text(encoding='utf-8')
    if 'MaterialSymbolsOutlined.woff2' in h:
        print('already', page); continue
    m = re.search(r'[ \t]*<link rel="preload" href="/fonts/Cairo/[^"]*"[^>]*>\n', h)
    assert m, page
    h = h[:m.end()] + tag + h[m.end():]
    p.write_text(h, encoding='utf-8')
    print('patched', page)
