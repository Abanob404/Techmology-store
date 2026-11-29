const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { boot } = require('../helpers/server');

let ctx, alerts = [], hook;
test.before(async () => {
  hook = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { alerts.push(b); res.end('ok'); }); });
  await new Promise(r => hook.listen(0, '127.0.0.1', r));
  ctx = await boot('h4', { ALERT_WEBHOOK_URL: `http://127.0.0.1:${hook.address().port}/hook` });
});
test.after(async () => { if (ctx) await ctx.close(); if (hook) hook.close(); });

test('H4: an attacker IP cannot lock the owner out; throttling is per username+IP', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { login } = ctx;
  const attacker = '30.0.0.1';
  for (let i = 0; i < 5; i++) assert.equal((await login('owner', 'wrong-password-' + i, {}, attacker)).status, 401);
  assert.equal((await login('owner', 'OwnerPassw0rd!!', {}, attacker)).status, 429);   // that IP/user pair is throttled
  assert.equal((await login('owner', 'OwnerPassw0rd!!', {}, '30.0.0.2')).status, 200);  // the real owner, elsewhere, is fine
  const owner = await ctx.models.AdminUser.findOne({ username: 'owner' });
  assert.ok(!owner.lockedUntil);
});

test('H4: unknown and existing usernames get identical responses (incl. when throttled)', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { login } = ctx;
  const seq = async (u, ip) => { const out = []; for (let i = 0; i < 6; i++) { const r = await login(u, 'nope-' + i, {}, ip); out.push([r.status, r.json.message]); } return out; };
  const known = await seq('owner', '31.0.0.1');
  const unknown = await seq('ghost-user', '31.0.0.2');
  assert.deepEqual(known, unknown);
  assert.equal(known[0][0], 401); assert.equal(known[5][0], 429);
});

test('H4: 20 failures from many IPs only slow the account down + send an alert, the owner can still log in', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { login } = ctx;
  for (let i = 0; i < 20; i++) await login('teamlead', 'bad-' + i, {}, `32.0.${Math.floor(i / 200)}.${i + 1}`);
  await new Promise(r => setTimeout(r, 300));
  assert.ok(alerts.some(a => a.includes('teamlead')), 'alert webhook received the threshold alert');
  // the soft limit adds a delay but never a hard lock; owner's own username is untouched by teamlead's counter
  const t0 = Date.now();
  const ok = await login('owner', 'OwnerPassw0rd!!', {}, '32.9.9.9');
  assert.equal(ok.status, 200);
  const bad = await login('teamlead', 'still-bad', {}, '32.9.9.10');
  assert.equal(bad.status, 401);
  assert.ok(Date.now() - t0 >= 1800, 'extra delay applied after the account threshold');
});
