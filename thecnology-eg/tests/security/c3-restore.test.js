const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('../helpers/server');

let ctx, token;
async function seed() {
  const { models } = ctx;
  await Promise.all(['Category', 'Product', 'Order', 'Coupon', 'Review', 'StockNotify', 'ReturnRequest', 'Analytics'].map(n => models[n].deleteMany({})));
  await models.Category.create({ name: 'كاميرات' });
  const prods = await models.Product.insertMany([1, 2, 3].map(i => ({ title: `منتج ${i}`, category: 'كاميرات', price: 100 * i, image: '/a.png' })));
  await models.Order.create({ orderNumber: 'WEB-1', customerName: 'a', customerPhone: '01000000000', customerAddress: 'x', subtotal: 1, total: 1, items: [{ productId: prods[0]._id, price: 1, lineTotal: 1 }] });
  await models.Settings.deleteMany({});
  await models.Settings.create({ posApiKey: 'ORIGINAL-POS-KEY-' + 'x'.repeat(20) });
}
async function counts() {
  const { models } = ctx;
  return { products: await models.Product.countDocuments(), orders: await models.Order.countDocuments(), settings: await models.Settings.countDocuments(), categories: await models.Category.countDocuments() };
}
function upload(obj) {
  const form = new FormData();
  form.append('backupFile', new Blob([typeof obj === 'string' ? obj : JSON.stringify(obj)], { type: 'application/json' }), 'backup.json');
  return form;
}
test.before(async () => { ctx = await boot('c3'); if (ctx) token = (await ctx.login('owner', 'OwnerPassw0rd!!', {}, '10.3.0.1')).json.token; });
test.after(async () => { if (ctx) await ctx.close(); });

test('C3: a backup with one invalid record is rejected with 400 and NOTHING is deleted', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  await seed();
  const before = await counts();
  const bad = { backupVersion: 11, categories: [{ name: 'x' }], products: [{ title: 'bad', category: 'c', price: 'abc', image: '/a.png' }], settings: [{}], orders: [] };
  const r = await ctx.api('POST', '/api/restore', { token, form: upload(bad) });
  assert.equal(r.status, 400);
  assert.equal(r.json.invalidCount, 1);
  assert.ok(!JSON.stringify(r.json).includes('Cast'), 'no raw mongoose error text');
  assert.deepEqual(await counts(), before);
  assert.deepEqual(before, { products: 3, orders: 1, settings: 1, categories: 1 });
  // unparsable file
  const r2 = await ctx.api('POST', '/api/restore', { token, form: upload('{not json') });
  assert.equal(r2.status, 400);
  assert.deepEqual(await counts(), before);
});

test('C3: a valid backup restores, counts match, POS key and unknown keys from the file are ignored', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  await seed();
  const good = {
    backupVersion: 11,
    categories: [{ name: 'شبكات' }, { name: '<b>أجهزة</b>' }],
    products: [1, 2, 3, 4, 5].map(i => ({ title: `p${i}`, category: i === 1 ? '<img src=x onerror=alert(1)>' : 'شبكات', price: i, image: '/a.png' })),
    settings: [{ posApiKey: 'ATTACKER-CHOSEN-KEY-' + 'z'.repeat(30), whatsappNumber: '201000000000' }],
    orders: [],
    adminUsers: [{ username: 'evil', password: 'x', permissions: ['all'] }],
    sessions: [{ jti: 'x' }]
  };
  const r = await ctx.api('POST', '/api/restore', { token, form: upload(good) });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(await counts(), { products: 5, orders: 0, settings: 1, categories: 2 });
  const st = await ctx.models.Settings.findOne().lean();
  assert.ok(st.posApiKey.startsWith('ORIGINAL-POS-KEY-'), 'POS key must not come from the file');
  assert.equal(st.whatsappNumber, '201000000000');
  assert.equal(await ctx.models.AdminUser.countDocuments({ username: 'evil' }), 0);
  const cats = (await ctx.models.Category.find().lean()).map(c => c.name).sort();
  assert.ok(cats.every(n => !/[<>]/.test(n)));
  assert.equal(await ctx.models.Product.countDocuments({ category: /[<>]/ }), 0);
});

test('C3: without transaction support a failing insert rolls back to the pre-restore data', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  await seed();
  const before = await counts();
  const original = ctx.mongoose.startSession;
  ctx.mongoose.startSession = async () => { const e = new Error('Transaction numbers are only allowed on a replica set member or mongos'); e.code = 20; throw e; };
  t.after(() => { ctx.mongoose.startSession = original; });
  const dup = { backupVersion: 11, categories: [{ name: 'dup' }, { name: 'dup' }], products: [{ title: 'n', category: 'c', price: 1, image: '/a.png' }], settings: [{}], orders: [] };
  const r = await ctx.api('POST', '/api/restore', { token, form: upload(dup) });
  assert.equal(r.status, 400);
  assert.deepEqual(await counts(), before);
  assert.equal((await ctx.models.Settings.findOne().lean()).posApiKey.startsWith('ORIGINAL-POS-KEY-'), true);
});

test('C3: backups never contain the POS API key', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  await seed();
  const r = await ctx.api('GET', '/api/backup', { token });
  assert.equal(r.status, 200);
  assert.ok(!r.text.includes('ORIGINAL-POS-KEY'));
});
