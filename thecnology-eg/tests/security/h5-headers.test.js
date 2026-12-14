const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { boot } = require('../helpers/server');
const root = path.join(__dirname, '../..');
const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
const REQUIRED = ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Permissions-Policy', 'Cross-Origin-Opener-Policy', 'Strict-Transport-Security', 'Content-Security-Policy', 'Content-Security-Policy-Report-Only'];

test('H5: vercel.json attaches the security headers to every path (route + headers array) and keeps Cache-Control', () => {
  const first = vercel.routes[0];
  assert.equal(first.continue, true);
  assert.ok(new RegExp('^' + first.src + '$').test('/') && new RegExp('^' + first.src + '$').test('/admin') && new RegExp('^' + first.src + '$').test('/app.js') && new RegExp('^' + first.src + '$').test('/robots.txt'));
  for (const h of REQUIRED) assert.ok(first.headers[h], `route header ${h}`);
  assert.equal(first.headers['X-Frame-Options'], 'DENY');
  const entry = vercel.headers.find(h => h.source === '/(.*)');
  for (const h of REQUIRED) assert.ok(entry.headers.some(x => x.key === h), `headers[] ${h}`);
  assert.equal(vercel.headers.filter(h => h.headers.some(x => x.key === 'Cache-Control')).length, 12);   // v2.9.13: was 12 in v2.9.12 too (maintenance + /services entries were added after this assertion was written)
  const noindex = vercel.routes.find(r => r.headers && r.headers['X-Robots-Tag']);
  assert.ok(noindex && new RegExp('^' + noindex.src + '$').test('/admin'));
  assert.match(first.headers['Content-Security-Policy'], /frame-ancestors 'none'/);
});

test('H5: every inline <script> in the HTML pages is covered by a hash in the CSP policy', () => {
  const csp = vercel.routes[0].headers['Content-Security-Policy-Report-Only'];
  for (const f of ['index.html', 'admin.html', 'products_page.html', 'services.html', 'maintenance.html', 'programs.html', 'program.html']) {
    const html = fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n?/g, '\n');
    for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
      const h = 'sha256-' + crypto.createHash('sha256').update(m[1], 'utf8').digest('base64');
      assert.ok(csp.includes(h), `${f}: inline script changed, update the hash in vercel.json (${h})`);
    }
  }
});

let ctx;
test('H5: Express answers carry the same headers and /api/csp-report accepts reports', async (t) => {
  ctx = await boot('h5');
  if (!ctx) return t.skip('MongoDB test instance not available');
  t.after(() => ctx.close());
  const r = await ctx.api('GET', '/api/settings');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  const rep = await ctx.api('POST', '/api/csp-report', { body: { 'csp-report': { 'violated-directive': 'script-src' } }, headers: { 'Content-Type': 'application/csp-report' } });
  assert.equal(rep.status, 204);
});
