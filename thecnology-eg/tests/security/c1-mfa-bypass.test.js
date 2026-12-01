const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { boot } = require('../helpers/server');

let ctx;
test.before(async () => { ctx = await boot('c1'); });
test.after(async () => { if (ctx) await ctx.close(); });

test('C1: temp 2FA token cannot be used as an admin token; replay and old tokens are rejected', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available (set MONGODB_TEST_URI)');
  const { api, login, models, internals } = ctx;

  let r = await login();
  assert.equal(r.status, 200);
  const ownerToken = r.json.token;
  r = await api('POST', '/api/admin/security/2fa/setup', { token: ownerToken });
  const secret = r.json.secret;
  r = await api('POST', '/api/admin/security/2fa/enable', { token: ownerToken, body: { code: internals.generateTotpCode(secret) } });
  assert.equal(r.status, 200);

  r = await login();
  assert.equal(r.json.mfaRequired, true);
  const tempToken = r.json.tempToken;
  for (const p of ['/api/admin/users', '/api/backup']) {
    assert.equal((await api('GET', p, { token: tempToken })).status, 401, p);
  }
  // /api/settings uses optional auth: the temp token is treated as anonymous (no private fields)
  const st = await api('GET', '/api/settings', { token: tempToken });
  assert.equal(st.status, 200);
  assert.equal(st.json.posApiKey, undefined);
  await models.Product.create({ title: 'hid', category: 'c', price: 1, image: '/x.png', isHidden: true });
  assert.equal((await api('GET', '/api/products', { token: tempToken })).json.length, 0);

  const bad = await api('POST', '/api/admin/login/2fa', { body: { tempToken, code: '000000' } });
  assert.equal(bad.status, 401);
  const ok = await api('POST', '/api/admin/login/2fa', { body: { tempToken, code: internals.generateTotpCode(secret) } });
  assert.equal(ok.status, 200);
  assert.equal((await api('GET', '/api/admin/users', { token: ok.json.token })).status, 200);
  const replay = await api('POST', '/api/admin/login/2fa', { body: { tempToken, code: internals.generateTotpCode(secret) } });
  assert.equal(replay.status, 401);

  const owner = await models.AdminUser.findOne({ username: 'owner' });
  const noJti = jwt.sign({ sub: owner._id.toString(), username: 'owner' }, process.env.JWT_SECRET, { expiresIn: '1h' });
  assert.equal((await api('GET', '/api/admin/users', { token: noJti })).status, 401);
});

test('C1: 5 wrong 2FA codes lock the second step for that user', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api, login, models, internals } = ctx;
  const { generateTotpCode, hashPassword } = internals;
  const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
  await models.AdminUser.create({ username: 'mfauser', password: hashPassword('MfaUserPass123'), permissions: ['view_reports'], totpEnabled: true, totpSecret: secret });
  const ip = '10.9.9.9';
  const r = await login('mfauser', 'MfaUserPass123', {}, ip);
  const tempToken = r.json.tempToken;
  let last;
  for (let i = 0; i < 5; i++) last = await api('POST', '/api/admin/login/2fa', { body: { tempToken, code: '111111' }, ip });
  assert.equal(last.status, 401);
  const locked = await api('POST', '/api/admin/login/2fa', { body: { tempToken, code: generateTotpCode(secret) }, ip });
  assert.equal(locked.status, 429);
});
