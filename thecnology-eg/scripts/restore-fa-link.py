import pathlib, re
ROOT = pathlib.Path('/tmp/build')
link = '    <link rel="stylesheet" href="/vendor/fontawesome/css/all.min.css" media="print" onload="this.media=\'all\'">\n'
for page in ['index.html', 'products_page.html', 'services.html', 'maintenance.html', 'programs.html', 'program.html']:
    p = ROOT / page
    h = p.read_text(encoding='utf-8')
    if 'fontawesome/css/all.min.css' in h:
        print('has', page); continue
    m = re.search(r'[ \t]*<link rel="stylesheet" href="/bundle-[^"]*">\n', h)
    assert m, page
    h = h[:m.end()] + link + h[m.end():]
    p.write_text(h, encoding='utf-8')
    print('restored FA link in', page)
