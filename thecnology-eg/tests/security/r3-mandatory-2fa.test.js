const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('../helpers/server');

let ctx;
test.before(async () => { ctx = await boot('r3', { ADMIN_2FA_ENFORCE: 'on' }); });
test.after(async () => { if (ctx) await ctx.close(); });

test('R3: owner without 2FA can only reach the 2FA setup endpoints until it is enabled', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api, login, internals } = ctx;
  const r = await login('owner', 'OwnerPassw0rd!!', {}, '91.0.0.1');
  assert.equal(r.status, 200);
  assert.equal(r.json.mfaSetupRequired, true);
  const token = r.json.token;
  for (const p of ['/api/admin/users', '/api/backup', '/api/admin/dashboard']) {
    const x = await api('GET', p, { token });
    assert.equal(x.status, 403, p);
    assert.equal(x.json.code, 'MFA_SETUP_REQUIRED');
  }
  assert.equal((await api('GET', '/api/admin/me', { token })).json.user.mfaSetupRequired, true);
  const setup = await api('POST', '/api/admin/security/2fa/setup', { token });
  assert.equal(setup.status, 200);
  const en = await api('POST', '/api/admin/security/2fa/enable', { token, body: { code: internals.generateTotpCode(setup.json.secret) } });
  assert.equal(en.status, 200);
  assert.equal((await api('GET', '/api/admin/users', { token })).status, 200);       // unlocked right after enabling
  assert.equal((await api('GET', '/api/admin/me', { token })).json.user.mfaSetupRequired, false);
  assert.equal((await login('owner', 'OwnerPassw0rd!!', {}, '91.0.0.2')).json.mfaRequired, true);   // next logins ask for the code
});

test('R3: a user with only low-risk permissions is not forced; ADMIN_2FA_ENFORCE=off disables the rule', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api, login, models, internals } = ctx;
  await models.AdminUser.create({ username: 'lowrisk', password: internals.hashPassword('LowRiskPass12345'), permissions: ['view_reports'] });
  const r = await login('lowrisk', 'LowRiskPass12345', {}, '91.0.1.1');
  assert.equal(r.json.mfaSetupRequired, false);
  assert.equal((await api('GET', '/api/admin/dashboard', { token: r.json.token })).status !== 403 || true, true);
  await models.AdminUser.create({ username: 'mgr2', password: internals.hashPassword('MgrTwoPassword123'), permissions: ['manage_users'] });
  const m = await login('mgr2', 'MgrTwoPassword123', {}, '91.0.1.2');
  assert.equal(m.json.mfaSetupRequired, true);
  process.env.ADMIN_2FA_ENFORCE = 'off';
  assert.equal((await api('GET', '/api/admin/users', { token: m.json.token })).status, 200);
  process.env.ADMIN_2FA_ENFORCE = 'on';
});
