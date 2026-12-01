const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path'), fs = require('fs'), http = require('http');
const { boot } = require('../helpers/server');
let JSDOM, VirtualConsole, requestInterceptor;
try { ({ JSDOM, VirtualConsole, requestInterceptor } = require('jsdom')); } catch (_) {}
const SITE = path.join(__dirname, '../..');

// Loads the real store/admin pages in jsdom with hostile data in MongoDB and checks that nothing is injected (C6).
test('C6: hostile DB content cannot inject elements/handlers into the store or the admin panel', { timeout: 120000 }, async (t) => {
  if (!JSDOM) return t.skip('jsdom not installed (npm i -D jsdom)');
  const ctx = await boot('c6dom');
  if (!ctx) return t.skip('MongoDB test instance not available');
  t.after(() => ctx.close());
  const P = '"><img id=pwn1 src=x><svg id=pwn2 onload=1>';
  const prod = await ctx.models.Product.create({
    title: P, category: P, price: 100, oldPrice: 150, image: 'javascript:alert(1)', brand: P, publicBrand: P,
    description: [P], tags: [P], customBadge: P, sku: P, warranty: P,
    additionalImages: [{ url: '" onerror="window.__x=1" x="' }],
    variants: [{ label: P, value: `x'),window.__x=2,('`, price: 100, stockQuantity: 3 }]
  });
  await ctx.models.Category.create({ name: P });
  const token = (await ctx.login('owner', 'OwnerPassw0rd!!', {}, '10.8.0.1')).json.token;
  // static + /api proxy
  const srv = http.createServer(async (req, res) => {
    if (req.url.startsWith('/api')) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const r = await fetch(ctx.baseUrl + req.url, { method: req.method, headers: { ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}), 'content-type': req.headers['content-type'] || 'application/json' }, body: ['GET','HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json' }); res.end(Buffer.from(await r.arrayBuffer())); return;
    }
    let f = req.url.split('?')[0]; if (f === '/') f = '/index.html';
    const fp = path.join(SITE, f);
    if (fs.existsSync(fp) && fs.statSync(fp).isFile()) { res.writeHead(200, { 'content-type': fp.endsWith('.js') ? 'text/javascript' : fp.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(fp)); } else { res.writeHead(404); res.end(); }
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  async function load(page, pre) {
    const vc = new VirtualConsole(); const errs = [];
    vc.on('jsdomError', e => errs.push(String(e.message).slice(0, 120)));
    const dom = await JSDOM.fromURL(base + page, { runScripts: 'dangerously', resources: { interceptors: [requestInterceptor(request => (request.url.startsWith(base) ? undefined : new Response('', { status: 200 })))] }, pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(w) { w.fetch = (u, o) => fetch(new URL(u, base), o); w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} })); w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} }; w.scrollTo = () => {}; if (pre) pre(w); } });
    await new Promise(r => setTimeout(r, 3500));
    return { dom, errs };
  }
  function report(name, { dom, errs }) {
    const d = dom.window.document;
    const bad = {
      injectedImg: !!d.getElementById('pwn1'), injectedSvg: !!d.getElementById('pwn2'),
      jsHref: d.querySelectorAll('a[href^="javascript:" i], img[src^="javascript:" i]').length,
      xFlag: dom.window.__x || 0,
      productCards: d.querySelectorAll('[data-product-id]').length, bodyLen: d.body.innerHTML.length
    };
    void (name, JSON.stringify(bad), 'jsErrors:', errs.length, errs.slice(0, 2));
    return bad;
  }
  const store = await load('/index.html'); const rs = report('STORE index', store);
  const prodPage = await load('/products_page.html'); const rp = report('STORE products_page', prodPage);
  await ctx.models.VisitorSession.create({ sessionId: 's9', visitorId: 'v9', source: `x'),window.__x=3,('`, medium: P, referrer: P, entryPage: P, exitPage: P, startedAt: new Date(), lastSeenAt: new Date() });
  await ctx.models.Visitor.create({ visitorId: 'v9', source: `x'),window.__x=3,('`, lastLandingPage: P, referrer: P, knownCustomerName: P, lastSeenAt: new Date(), firstSeenAt: new Date() });
  const admin = await load('/admin.html', w => { w.sessionStorage.setItem('tech_admin_token', token); w.sessionStorage.setItem('tech_current_user', JSON.stringify({ id: 'x', username: 'owner', role: 'owner', permissions: ['all'] })); });
  for (const tab of ['products','categories','settings','analytics','orders','users','logs','marketing','reviews','customers']) { try { admin.dom.window.switchTab && admin.dom.window.switchTab(tab); await new Promise(r=>setTimeout(r,900)); } catch(e){} }
  const ra = report('ADMIN', admin);
  const dd = admin.dom.window.document; void ('ADMIN tab buttons', dd.querySelectorAll('[data-cat]').length, 'category rows', dd.querySelectorAll('#categoriesList button, #categoryList button').length, 'loggedIn', !!dd.getElementById('adminContainer') && !dd.getElementById('adminContainer').classList.contains('hidden'));

  if (srv.closeAllConnections) srv.closeAllConnections();
  srv.close();
  for (const [name, r] of [['store index', rs], ['store products', rp], ['admin', ra]]) {
    assert.equal(r.injectedImg, false, name + ': injected <img>');
    assert.equal(r.injectedSvg, false, name + ': injected <svg>');
    assert.equal(r.jsHref, 0, name + ': javascript: URL in href/src');
    assert.equal(r.xFlag, 0, name + ': script executed');
  }
  assert.ok(rs.productCards >= 1, 'store rendered the product');
});

// jsdom keeps sockets/timers of the pages alive; results are already reported, so end this test file's process.
test.after(() => { setTimeout(() => process.exit(process.exitCode || 0), 1500).unref(); });
