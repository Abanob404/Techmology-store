const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('../helpers/server');

let ctx, token;
test.before(async () => { ctx = await boot('c4'); if (ctx) token = (await ctx.login('owner', 'OwnerPassw0rd!!', {}, '10.4.0.1')).json.token; });
test.after(async () => { if (ctx) await ctx.close(); });

test('C4: /api/emergency-clean no longer exists and deletes nothing', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api, models } = ctx;
  await models.Product.insertMany([
    { title: 'real 1', category: 'غير مصنف', price: 10, image: '/assets/no-image.svg' },
    { title: 'real 2', category: 'كاميرات', price: 20, image: '' + 'https://res.cloudinary.com/x/a.webp' },
    { title: 'real 3', category: 'غير مصنف', price: 30, image: 'https://placehold.co/10' }
  ]);
  for (const method of ['DELETE', 'GET', 'POST']) {
    const r = await api(method, '/api/emergency-clean', { token });
    assert.equal(r.status, 404, method);
  }
  assert.equal(await models.Product.countDocuments(), 3);
});
