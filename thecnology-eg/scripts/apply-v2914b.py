#!/usr/bin/env python3
"""v2.9.14 part 2: use the head-level catalog prefetch, pre-render the product skeleton,
bump the service-worker cache, and point the server's LCP preload at the URL the grid really uses."""
import pathlib, re

ROOT = pathlib.Path('/tmp/build')

# 1. app.js: consume the prefetch started in <head>
app = ROOT / 'app.js'
js = app.read_text(encoding='utf-8')
old = """        const productsPromise = fetch(API_URL).then(r => {
            if (!r.ok) throw new Error(`Products API ${r.status}`);
            return r.json();
        });"""
new = """        // v2.9.14: the <head> starts this request during HTML parse (window.__techProductsPrefetch),
        // so the catalog no longer waits for app.js to download and execute. Falls back to a direct
        // fetch when the prefetch is missing or failed.
        const fetchProductsNow = () => fetch(API_URL).then(r => {
            if (!r.ok) throw new Error(`Products API ${r.status}`);
            return r.json();
        });
        const productsPromise = (window.__techProductsPrefetch || Promise.resolve(null))
            .then(data => data || fetchProductsNow());"""
assert old in js, 'productsPromise block not found'
js = js.replace(old, new, 1)
app.write_text(js, encoding='utf-8')
print('app.js patched')

# 2. products_page.html: real skeleton markup so the grid has its height before app.js runs
page = ROOT / 'products_page.html'
html = page.read_text(encoding='utf-8')
card = ('                    <article class="glass-panel rounded-xl overflow-hidden flex flex-col h-full border border-outline-variant/30 animate-pulse">\n'
        '                        <div class="relative aspect-square bg-surface-variant/50 w-full"></div>\n'
        '                        <div class="p-3 md:p-5 flex flex-col flex-1 gap-3">\n'
        '                            <div class="h-3 bg-surface-variant/50 rounded w-1/4"></div>\n'
        '                            <div class="h-5 bg-surface-variant/50 rounded w-3/4 mb-2"></div>\n'
        '                            <div class="space-y-2 mb-4">\n'
        '                                <div class="h-2 bg-surface-variant/30 rounded w-full"></div>\n'
        '                                <div class="h-2 bg-surface-variant/30 rounded w-5/6"></div>\n'
        '                                <div class="h-2 bg-surface-variant/30 rounded w-4/6"></div>\n'
        '                            </div>\n'
        '                            <div class="mt-auto pt-3 md:pt-4 border-t border-outline-variant/30 flex justify-between">\n'
        '                                <div class="h-6 bg-surface-variant/50 rounded w-1/3"></div>\n'
        '                                <div class="h-6 bg-surface-variant/50 rounded w-8 rounded-full"></div>\n'
        '                            </div>\n'
        '                        </div>\n'
        '                    </article>\n')
marker = '                <!-- Products will be injected by app.js here -->'
assert marker in html
html = html.replace(marker, '                <!-- v2.9.14: skeleton reserved here (not only by app.js) so the grid keeps its height from first paint -->\n'
                            '                <div class="sr-only">جاري تحميل المنتجات…</div>\n' + card * 8, 1)
page.write_text(html, encoding='utf-8')
print('products_page.html skeleton inlined')

# 3. service worker cache name + shell
sw = ROOT / 'sw.js'
s = sw.read_text(encoding='utf-8')
s = s.replace("const CACHE_NAME = 'technology-store-v11-9-13-product-urls';", "const CACHE_NAME = 'technology-store-v11-9-14-pagespeed';")
s = s.replace("  '/app.js',", "  '/app.min.js',\n  '/share.min.js',\n  '/bundle/catalog.min.css',\n  '/bundle/services.min.css',\n  '/bundle/maintenance.min.css',\n  '/bundle/programs.min.css',")
sw.write_text(s, encoding='utf-8')
print('sw.js bumped')

# 4. server: preload the exact image URL the grid requests (w_400,h_400,c_fit,q_auto,f_auto)
srv = ROOT / 'server/index.js'
s = srv.read_text(encoding='utf-8')
old = "            const url = p.image.replace('/upload/', '/upload/w_220,h_220,c_fit,q_auto,f_auto/');"
new = "            // v2.9.14: match the URL app.js builds for the card image (getOptimizedImageUrl(…, 400, 400)),\n            // otherwise the preload is thrown away and the LCP image is discovered late.\n            const url = p.image.replace('/upload/', '/upload/w_400,h_400,c_fit,q_auto,f_auto/');"
assert old in s, 'server preload line not found'
s = s.replace(old, new, 1)
srv.write_text(s, encoding='utf-8')
print('server preload patched')
