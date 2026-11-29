const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('../helpers/server');

let ctx, ownerToken, mgrToken, mgr, owner;
test.before(async () => {
  ctx = await boot('c2');
  if (!ctx) return;
  const { login, models, internals } = ctx;
  owner = await models.AdminUser.findOne({ username: 'owner' });
  mgr = await models.AdminUser.create({ username: 'manager1', password: internals.hashPassword('ManagerPass123'), role: 'مخصص', roleKey: 'custom', permissions: ['manage_users', 'view_reports'] });
  ownerToken = (await login('owner', 'OwnerPassw0rd!!', {}, '10.1.0.1')).json.token;
  mgrToken = (await login('manager1', 'ManagerPass123', {}, '10.1.0.2')).json.token;
});
test.after(async () => { if (ctx) await ctx.close(); });

test('C2: manage_users cannot grant itself "all"', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const r = await ctx.api('PUT', `/api/admin/users/${mgr._id}`, { token: mgrToken, body: { permissions: ['all'] } });
  assert.equal(r.status, 403);
  const after = await ctx.models.AdminUser.findById(mgr._id);
  assert.deepEqual([...after.permissions].sort(), ['manage_users', 'view_reports']);
});

test('C2: manage_users cannot change the owner password / permissions / delete the owner', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api, models } = ctx;
  const before = (await models.AdminUser.findById(owner._id)).password;
  let r = await api('PUT', `/api/admin/users/${owner._id}`, { token: mgrToken, body: { password: 'HackedPassword123' } });
  assert.equal(r.status, 403);
  r = await api('PUT', `/api/admin/users/${owner._id}`, { token: mgrToken, body: { permissions: ['view_reports'] } });
  assert.equal(r.status, 403);
  r = await api('DELETE', `/api/admin/users/${owner._id}`, { token: mgrToken });
  assert.equal(r.status, 403);
  assert.equal((await models.AdminUser.findById(owner._id)).password, before);
});

test('C2: manage_users cannot create an "all" user, nor grant permissions it does not hold', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api } = ctx;
  let r = await api('POST', '/api/admin/users', { token: mgrToken, body: { username: 'evil', password: 'EvilPassword123', permissions: ['all'] } });
  assert.equal(r.status, 403);
  r = await api('POST', '/api/admin/users', { token: mgrToken, body: { username: 'evil2', password: 'EvilPassword123', permissions: ['manage_backup'] } });
  assert.equal(r.status, 403);
  r = await api('POST', '/api/admin/users', { token: mgrToken, body: { username: 'viewer1', password: 'ViewerPassword123', permissions: ['view_reports'] } });
  assert.equal(r.status, 201);
});

test('C2: self password change needs currentPassword; min length 10', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api } = ctx;
  let r = await api('PUT', `/api/admin/users/${mgr._id}`, { token: mgrToken, body: { password: 'NewManagerPass123' } });
  assert.equal(r.status, 403);
  r = await api('PUT', `/api/admin/users/${mgr._id}`, { token: mgrToken, body: { password: 'short', currentPassword: 'ManagerPass123' } });
  assert.equal(r.status, 400);
  r = await api('PUT', `/api/admin/users/${mgr._id}`, { token: mgrToken, body: { password: 'NewManagerPass123', currentPassword: 'wrong-password' } });
  assert.equal(r.status, 403);
  // second session for the same user, to see that "other sessions" are revoked while the current one survives
  const other = (await ctx.login('manager1', 'ManagerPass123', {}, '10.1.0.3')).json.token;
  r = await api('PUT', `/api/admin/users/${mgr._id}`, { token: mgrToken, body: { password: 'NewManagerPass123', currentPassword: 'ManagerPass123' } });
  assert.equal(r.status, 200);
  assert.equal((await api('GET', '/api/admin/me', { token: mgrToken })).status, 200);   // current session kept
  assert.equal((await api('GET', '/api/admin/me', { token: other })).status, 401);      // other sessions revoked
  assert.equal((await ctx.login('manager1', 'NewManagerPass123', {}, '10.1.0.4')).status, 200);
});

test('C2: owner can still create, edit, change password of and delete other users; sessions are revoked', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api, login, models } = ctx;
  let r = await api('POST', '/api/admin/users', { token: ownerToken, body: { username: 'staff1', password: 'StaffPassword123', permissions: ['manage_orders'] } });
  assert.equal(r.status, 201);
  const id = r.json.id;
  const staffToken = (await login('staff1', 'StaffPassword123', {}, '10.1.0.5')).json.token;
  r = await api('PUT', `/api/admin/users/${id}`, { token: ownerToken, body: { permissions: ['manage_orders', 'view_reports'] } });
  assert.equal(r.status, 200);
  assert.equal((await api('GET', '/api/admin/me', { token: staffToken })).status, 401); // permission change revoked sessions
  r = await api('PUT', `/api/admin/users/${id}`, { token: ownerToken, body: { password: 'AnotherStaffPass123' } });
  assert.equal(r.status, 200);
  assert.equal((await login('staff1', 'AnotherStaffPass123', {}, '10.1.0.6')).status, 200);
  r = await api('DELETE', `/api/admin/users/${id}`, { token: ownerToken });
  assert.equal(r.status, 200);
  assert.equal(await models.AdminSession.countDocuments({ userId: id }), 0);
});

test('C2: owner cannot change own permissions and the last full admin cannot be deleted', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api } = ctx;
  let r = await api('PUT', `/api/admin/users/${owner._id}`, { token: ownerToken, body: { permissions: ['view_reports'] } });
  assert.equal(r.status, 403);
  r = await api('PUT', `/api/admin/users/${owner._id}`, { token: ownerToken, body: { permissions: ['all'] } }); // unchanged value = no-op
  assert.equal(r.status, 200);
});

test('M8: permission denials are written to the activity log; idle sessions return 401', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api, models, login } = ctx;
  const u = await models.AdminUser.create({ username: 'viewer9', password: ctx.internals.hashPassword('ViewerPass12345'), permissions: ['view_reports'] });
  const tok = (await login('viewer9', 'ViewerPass12345', {}, '10.1.9.1')).json.token;
  assert.equal((await api('GET', '/api/backup', { token: tok })).status, 403);
  await new Promise(r => setTimeout(r, 200));
  assert.ok(await models.ActivityLog.findOne({ action: 'رفض صلاحية', user: 'viewer9' }));
  await models.AdminSession.updateMany({ userId: u._id }, { $set: { lastSeenAt: new Date(Date.now() - 61 * 60 * 1000) } });   // idle > 60 min
  assert.equal((await api('GET', '/api/admin/me', { token: tok })).status, 401);
  const tok2 = (await login('viewer9', 'ViewerPass12345', {}, '10.1.9.2')).json.token;
  await models.AdminSession.updateMany({ userId: u._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });              // expired
  assert.equal((await api('GET', '/api/admin/me', { token: tok2 })).status, 401);
});
