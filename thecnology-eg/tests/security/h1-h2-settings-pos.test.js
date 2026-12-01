const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('../helpers/server');

let ctx, token;
test.before(async () => { ctx = await boot('h12'); if (ctx) token = (await ctx.login('owner', 'OwnerPassw0rd!!', {}, '40.0.0.1')).json.token; });
test.after(async () => { if (ctx) await ctx.close(); });

test('H1: after logout the old token sees only visible products and no settings secrets; live admin still sees hidden ones', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api, models } = ctx;
  await models.Product.create([{ title: 'visible', category: 'c', price: 1, image: '/a.png' }, { title: 'secret', category: 'c', price: 1, image: '/a.png', isHidden: true }]);
  assert.equal((await api('GET', '/api/products', { token })).json.length, 2);              // live admin sees hidden
  const live = await api('GET', '/api/settings', { token });
  assert.equal(live.json.posApiKey, undefined);
  assert.equal(live.json.posApiKeyConfigured, true);
  assert.match(live.json.posApiKeyMasked, /^••••.{4}$/);
  assert.ok(!live.text.includes(process.env.POS_API_KEY));
  assert.equal((await api('POST', '/api/admin/logout', { token })).status, 200);
  const prods = await api('GET', '/api/products', { token });
  assert.deepEqual(prods.json.map(p => p.title), ['visible']);
  const st = await api('GET', '/api/settings', { token });
  assert.equal(st.json.posApiKey, undefined); assert.equal(st.json.posApiKeyMasked, undefined);
  token = (await ctx.login('owner', 'OwnerPassw0rd!!', {}, '40.0.0.2')).json.token;
});

test('H1: saving a POS key needs 32+ chars and is never echoed back', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api } = ctx;
  const form = k => { const f = new FormData(); f.append('posApiKey', k); return f; };
  assert.equal((await api('POST', '/api/settings', { token, form: form('short-key') })).status, 400);
  const newKey = 'N'.repeat(40);
  const r = await api('POST', '/api/settings', { token, form: form(newKey) });
  assert.equal(r.status, 200);
  assert.ok(!r.text.includes(newKey));
  assert.equal(r.json.posApiKeyMasked, '••••NNNN');
  process.env.__NEWKEY = newKey;
});

test('H2: header key works, query-string key is refused, timing-safe compare, 429 after 30 wrong keys per IP', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api } = ctx;
  const good = process.env.__NEWKEY;
  assert.equal((await api('GET', '/api/pos/ping', { headers: { 'x-pos-api-key': good }, ip: '41.0.0.1' })).status, 200);
  assert.equal((await api('GET', `/api/pos/ping?x-pos-api-key=${good}`, { ip: '41.0.0.1' })).status, 401);
  assert.equal((await api('GET', '/api/pos/ping', { headers: { 'x-pos-api-key': good + 'x' }, ip: '41.0.0.1' })).status, 401);
  assert.equal((await api('GET', '/api/pos/ping', { ip: '41.0.0.1' })).status, 401);
  const statuses = [];
  for (let i = 0; i < 40; i++) statuses.push((await api('GET', '/api/pos/ping', { headers: { 'x-pos-api-key': 'wrong-' + i }, ip: '41.0.0.9' })).status);
  assert.equal(statuses.filter(s => s === 401).length, 30);
  assert.equal(statuses.filter(s => s === 429).length, 10);
  assert.equal((await api('GET', '/api/pos/ping', { headers: { 'x-pos-api-key': good }, ip: '41.0.0.9' })).status, 429);   // blocked IP stays blocked
  assert.equal((await api('GET', '/api/pos/ping', { headers: { 'x-pos-api-key': good }, ip: '41.0.0.2' })).status, 200);   // other IPs unaffected
});

test('P1: public product list keeps its CDN cache + ETag, admin responses are no-store, Vary: Authorization', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api } = ctx;
  const pub = await api('GET', '/api/products', { ip: '42.0.0.1' });
  assert.equal(pub.status, 200);
  assert.match(pub.headers.get('cache-control'), /s-maxage=45/);
  assert.match(pub.headers.get('vary') || '', /Authorization/i);
  assert.ok(pub.headers.get('etag'));
  const adm = await api('GET', '/api/products', { token, ip: '42.0.0.2' });
  assert.equal(adm.headers.get('cache-control'), 'no-store');
});
