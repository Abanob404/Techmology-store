const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('../helpers/server');

let ctx;
test.before(async () => { ctx = await boot('r12'); });
test.after(async () => { if (ctx) await ctx.close(); });

test('R1: weak or default JWT secrets are detected and admin login is refused (503, generic message)', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { isWeakSecret, validateEnvironment } = ctx.internals;
  for (const weak of ['', 'secret', 'changeme', 'a'.repeat(40), 'short-secret-123']) assert.equal(isWeakSecret(weak), true, weak);
  assert.equal(isWeakSecret(require('crypto').randomBytes(32).toString('hex')), false);
  const good = process.env.JWT_SECRET;
  assert.equal((await ctx.login('owner', 'OwnerPassw0rd!!', {}, '90.0.0.1')).status, 200);
  process.env.JWT_SECRET = 'too-short';
  const r = await ctx.login('owner', 'OwnerPassw0rd!!', {}, '90.0.0.2');
  assert.equal(r.status, 503);
  assert.ok(!/JWT/.test(JSON.stringify(r.json)), 'does not leak the variable name');
  const warnings = []; const orig = console.warn; console.warn = (...a) => warnings.push(a.join(' '));
  const problems = validateEnvironment(); console.warn = orig;
  assert.ok(problems.some(p => p.startsWith('JWT_SECRET')) && warnings.length >= 1);
  assert.ok(!warnings.join('\n').includes('too-short'), 'values are never printed');
  process.env.JWT_SECRET = good;
  assert.equal((await ctx.login('owner', 'OwnerPassw0rd!!', {}, '90.0.0.3')).status, 200);
});

test('R2: legacy plain-text passwords are migrated to scrypt at startup and the plain comparison is gone', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { models, internals, login } = ctx;
  assert.equal(internals.verifyPassword('plainpass', 'plainpass'), false);
  await models.AdminUser.collection.insertOne({ username: 'legacy1', password: 'LegacyPlain123', role: 'x', roleKey: 'custom', permissions: ['view_reports'], createdAt: new Date() });
  assert.equal((await login('legacy1', 'LegacyPlain123', {}, '90.1.0.1')).status, 401);       // before migration the plain path no longer works
  await internals.migrateLegacyPasswords();
  const u = await models.AdminUser.findOne({ username: 'legacy1' }).select('+password');
  assert.ok(u.password.startsWith('scrypt$'));
  assert.equal((await login('legacy1', 'LegacyPlain123', {}, '90.1.0.2')).status, 200);       // same password still works after migration
});

test('R2: the initial admin needs ADMIN_PASSWORD of 12+ characters', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { models, internals } = ctx;
  await models.AdminUser.deleteMany({});
  process.env.ADMIN_USERNAME = 'boss'; process.env.ADMIN_PASSWORD = 'short11chars';   // 12 chars? make it 11
  process.env.ADMIN_PASSWORD = 'short-11-ch';
  await internals.initDefaultAdmin();
  assert.equal(await models.AdminUser.countDocuments(), 0);
  process.env.ADMIN_PASSWORD = 'long-enough-password';
  await internals.initDefaultAdmin();
  assert.equal(await models.AdminUser.countDocuments({ username: 'boss' }), 1);
});
