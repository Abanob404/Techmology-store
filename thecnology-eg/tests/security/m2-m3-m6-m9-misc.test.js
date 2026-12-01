const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { boot } = require('../helpers/server');

let ctx;
test.before(async () => { ctx = await boot('m2369'); });
test.after(async () => { if (ctx) await ctx.close(); });
const EP = 'https://fcm.googleapis.com/fcm/send/abc123';

test('M2: DELETE push subscription needs endpoint + both keys that match; POST caps sizes', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api, models } = ctx;
  await models.PushSubscription.create({ endpoint: EP, keys: { p256dh: 'P256', auth: 'AUTH' } });
  assert.equal((await api('DELETE', '/api/push/subscribe', { ip: '80.0.0.1', body: { endpoint: EP } })).status, 400);
  assert.equal((await api('DELETE', '/api/push/subscribe', { ip: '80.0.0.1', body: { endpoint: { $ne: 1 }, keys: { p256dh: 'P256', auth: 'AUTH' } } })).status, 400);
  assert.equal(await models.PushSubscription.countDocuments(), 1);
  await api('DELETE', '/api/push/subscribe', { ip: '80.0.0.1', body: { endpoint: EP, keys: { p256dh: 'P256', auth: 'WRONG' } } });
  assert.equal(await models.PushSubscription.countDocuments(), 1, 'wrong key must not delete');
  assert.equal((await api('DELETE', '/api/push/subscribe', { ip: '80.0.0.1', body: { endpoint: EP, keys: { p256dh: 'P256', auth: 'AUTH' } } })).status, 200);
  assert.equal(await models.PushSubscription.countDocuments(), 0);
  const big = await api('POST', '/api/push/subscribe', { ip: '80.0.0.2', body: { endpoint: EP + 'x'.repeat(700), keys: { p256dh: 'a', auth: 'b' } } });
  assert.ok([400, 503].includes(big.status));
});

test('M3: malformed JSON returns JSON 400, never the HTML error page; no err.message in responses', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const r = await ctx.api('POST', '/api/orders', { ip: '80.0.0.3', body: '{"broken": ', headers: {} });
  assert.equal(r.status, 400);
  assert.deepEqual(r.json, { message: 'طلب غير صالح' });
  const src = fs.readFileSync(path.join(__dirname, '../../server/index.js'), 'utf8');
  const leaks = src.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /\.(json|send)\([^;]*\b(err|error)\.message/.test(l) && !/safeMsg|posReason/.test(l));
  assert.deepEqual(leaks, []);
});

test('M6: no x-powered-by, robots.txt does not advertise the admin paths', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const r = await ctx.api('GET', '/robots.txt');
  assert.equal(r.headers.get('x-powered-by'), null);
  assert.ok(!/admin/i.test(r.text));
  assert.match(fs.readFileSync(path.join(__dirname, '../../admin.html'), 'utf8'), /<meta name="robots" content="noindex/);
});

test('M9: cron needs the exact secret (timing-safe), generic 401 otherwise', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api } = ctx;
  assert.equal((await api('GET', '/api/cron/backup')).status, 401);
  const bad = await api('GET', '/api/cron/backup', { headers: { Authorization: 'Bearer wrong' } });
  assert.equal(bad.status, 401); assert.deepEqual(bad.json, { message: 'Unauthorized' });
  const ok = await api('GET', '/api/cron/backup', { headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } });
  assert.notEqual(ok.status, 401);                       // passes auth (Cloudinary is not configured in tests, so the backup itself fails generically)
  assert.ok(!/Cloudinary|cloud_name|Must supply/i.test(ok.text));
});
