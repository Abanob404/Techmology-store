const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { boot } = require('../helpers/server');

let ctx, hook, alerts = [];
test.before(async () => {
  hook = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { alerts.push(b); res.end('ok'); }); });
  await new Promise(r => hook.listen(0, '127.0.0.1', r));
  ctx = await boot('r7p5', { ALERT_WEBHOOK_URL: `http://127.0.0.1:${hook.address().port}/h` });
});
test.after(async () => { if (ctx) await ctx.close(); if (hook) hook.close(); });
const wait = () => new Promise(r => setTimeout(r, 250));
const has = (needle) => alerts.some(a => a.includes(needle));

test('P5: alerts fire for new device/IP, 5 failed logins, user changes, backup download and restore (webhook down never blocks)', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api, login, models } = ctx;
  const ua = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120' };
  assert.equal((await login('owner', 'OwnerPassw0rd!!', ua, '93.0.0.1')).status, 200);
  await wait(); assert.equal(has('جهاز أو IP جديد'), false, 'first ever login does not alert');
  assert.equal((await login('owner', 'OwnerPassw0rd!!', ua, '93.0.0.1')).status, 200);
  await wait(); assert.equal(has('جهاز أو IP جديد'), false, 'same device/IP does not alert');
  const second = await login('owner', 'OwnerPassw0rd!!', ua, '93.0.0.2');
  await wait(); assert.equal(has('جهاز أو IP جديد'), true, 'new IP alerts');
  const token = second.json.token;

  for (let i = 0; i < 5; i++) await login('owner', 'wrong-' + i, ua, '93.0.0.9');
  await wait(); assert.equal(has('5 محاولات دخول فاشلة'), true);

  let r = await api('POST', '/api/admin/users', { token, body: { username: 'newbie', password: 'NewbiePassword123', permissions: ['view_reports'] } });
  assert.equal(r.status, 201); await wait(); assert.equal(has('إضافة مستخدم إدارة'), true);
  r = await api('PUT', `/api/admin/users/${r.json.id}`, { token, body: { permissions: ['view_reports', 'manage_orders'] } });
  assert.equal(r.status, 200); await wait(); assert.equal(has('تغيير صلاحيات'), true);

  assert.equal((await api('GET', '/api/backup', { token, ip: '93.0.0.2' })).status, 200);
  await wait(); assert.equal(has('تحميل نسخة احتياطية'), true);
  const log = await models.ActivityLog.findOne({ action: 'تحميل نسخة احتياطية' }).lean();
  assert.match(log.details, /IP 93\.0\.0\.2/);

  const form = new FormData();
  form.append('backupFile', new Blob([JSON.stringify({ categories: [], products: [], settings: [{}] })]), 'b.json');
  assert.equal((await api('POST', '/api/restore', { token, form, ip: '93.0.0.2' })).status, 200);
  await wait(); assert.equal(has('استعادة نسخة احتياطية'), true);
  assert.match((await models.ActivityLog.findOne({ action: 'استعادة نسخة احتياطية' }).lean()).details, /IP 93\.0\.0\.2/);
});

test('P5: a dead webhook never blocks or breaks the request', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const saved = process.env.ALERT_WEBHOOK_URL;
  process.env.ALERT_WEBHOOK_URL = 'http://127.0.0.1:1/unreachable';
  const t0 = Date.now();
  const r = await ctx.login('owner', 'OwnerPassw0rd!!', { 'User-Agent': 'other-ua' }, '93.5.0.1');
  process.env.ALERT_WEBHOOK_URL = saved;
  assert.equal(r.status, 200);
  assert.ok(Date.now() - t0 < 3000);
});
