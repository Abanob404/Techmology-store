const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), os = require('os');
const { boot } = require('../helpers/server');

let ctx, token;
test.before(async () => { ctx = await boot('r456'); if (ctx) token = (await ctx.login('owner', 'OwnerPassw0rd!!', {}, '92.0.0.1')).json.token; });
test.after(async () => { if (ctx) await ctx.close(); });

const PNG = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(64)]);
function productForm(files) {
  const f = new FormData();
  f.append('title', 'منتج'); f.append('category', 'c'); f.append('price', '10');
  for (const name of files) f.append('images', new Blob([PNG], { type: 'image/png' }), name);
  return f;
}
const tmpFiles = () => fs.readdirSync('/tmp').filter(n => n.startsWith('tmp-'));

test('R4: wrong extension and too many files are rejected with 400, temp files are removed', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const before = tmpFiles().length;
  let r = await ctx.api('POST', '/api/products', { token, form: productForm(['shell.php']) });
  assert.equal(r.status, 400); assert.match(r.json.message, /امتداد/);
  r = await ctx.api('POST', '/api/products', { token, form: productForm(Array.from({ length: 11 }, (_, i) => `p${i}.png`)) });
  assert.equal(r.status, 400); assert.match(r.json.message, /10/);
  await new Promise(r => setTimeout(r, 300));
  assert.equal(tmpFiles().length, before, 'no temp upload files left behind');
  // a valid png passes validation (it then fails at Cloudinary which is not configured in tests, with a generic message)
  r = await ctx.api('POST', '/api/products', { token, form: productForm(['ok.png']) });
  assert.notEqual(r.status, 400);
  assert.ok(!/cloud_name|api_key|Must supply/i.test(r.text));
});

test('R5: no wildcard subdomain CORS; explicit origins still work', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const get = origin => ctx.api('GET', '/api/settings', { headers: { Origin: origin } });
  assert.equal((await get('https://technology-store-eg.vercel.app')).headers.get('access-control-allow-origin'), 'https://technology-store-eg.vercel.app');
  assert.equal((await get('https://evil.technology-store-eg.vercel.app')).headers.get('access-control-allow-origin'), null);
  assert.equal((await get('https://attacker.example')).headers.get('access-control-allow-origin'), null);
});

test('R6: SSR/HTML responses carry the CSP identical to vercel.json; API responses do not need it', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, '../../vercel.json'), 'utf8')).routes[0].headers;
  const p = await ctx.models.Product.create({ title: 'csp', category: 'c', price: 1, image: '/a.png' });
  const page = await ctx.api('GET', `/p/${p._id}`, { ip: '92.1.0.1' });
  assert.equal(page.headers.get('content-security-policy'), vercel['Content-Security-Policy']);
  assert.equal(page.headers.get('content-security-policy-report-only'), vercel['Content-Security-Policy-Report-Only']);
  assert.equal((await ctx.api('GET', '/api/settings')).headers.get('content-security-policy'), null);
});
