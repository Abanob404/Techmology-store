const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path'), fs = require('fs'), http = require('http');
let JSDOM, VirtualConsole, requestInterceptor;
try { ({ JSDOM, VirtualConsole, requestInterceptor } = require('jsdom')); } catch (_) {}
const SITE = path.join(__dirname, '../..');

// R8: the legacy analytics renderer and the visitors table must escape stored data (text AND attribute context).
test('R8: hostile visitor/analytics data cannot inject elements or attributes into the admin dashboard', { timeout: 60000 }, async (t) => {
  if (!JSDOM) return t.skip('jsdom not installed');
  const A = '" onmouseover="window.__x=1" data-pwn="1';
  const B = '<img id=pwn1 src=x onerror="window.__x=2">';
  const srv = http.createServer((req, res) => {
    let f = req.url.split('?')[0]; if (f === '/') f = '/admin.html';
    const fp = path.join(SITE, f);
    if (req.url.startsWith('/api')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url.startsWith('/api/analytics/visitors')) return res.end(JSON.stringify({ uniqueCount: 1, visitors: [{ timestamp: Date.now(), location: B, ip: B, device: A, referrer: A, utmSource: A + B }] }));
      return res.end('{}');
    }
    if (fs.existsSync(fp) && fs.statSync(fp).isFile()) { res.writeHead(200, { 'content-type': fp.endsWith('.js') ? 'text/javascript' : fp.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(fp)); } else { res.writeHead(404); res.end(); }
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const vc = new VirtualConsole();
  const dom = await JSDOM.fromURL(base + '/admin.html', { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    resources: { interceptors: [requestInterceptor(request => (request.url.startsWith(base) ? undefined : new Response('', { status: 200 })))] },
    beforeParse(w) { w.fetch = (u, o) => fetch(new URL(u, base), o); w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }); w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} }; w.scrollTo = () => {};
      w.sessionStorage.setItem('tech_admin_token', 'x'); w.sessionStorage.setItem('tech_current_user', JSON.stringify({ id: 'x', username: 'owner', role: 'owner', permissions: ['all'] })); } });
  await new Promise(r => setTimeout(r, 2500));
  const w = dom.window, d = w.document;
  w.renderAnalyticsData({ total_visits: 1, views: { a: { title: B + A, count: 3 } }, cart_adds: {}, whatsapp_orders: { a: { title: B + A, count: 2 } }, page_visits: { [B + A]: 4 } });
  await w.loadUniqueVisitors();
  const tb = d.getElementById('analytics-visitors-table');
  const bad = { img: !!d.getElementById('pwn1'), attr: d.querySelectorAll('[data-pwn],[onmouseover]').length, x: w.__x || 0, rows: tb ? tb.children.length : -1 };
  if (srv.closeAllConnections) srv.closeAllConnections(); srv.close();
  assert.equal(bad.rows, 1, 'visitor row rendered');
  assert.equal(bad.img, false); assert.equal(bad.attr, 0); assert.equal(bad.x, 0);
});
test.after(() => { setTimeout(() => process.exit(process.exitCode || 0), 1500).unref(); });
