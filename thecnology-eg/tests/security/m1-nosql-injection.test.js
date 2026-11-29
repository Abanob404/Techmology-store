const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('../helpers/server');

let ctx, prod;
test.before(async () => {
  ctx = await boot('m1');
  if (!ctx) return;
  prod = await ctx.models.Product.create({ title: 'كاميرا', category: 'كاميرات', price: 500, image: '/a.png', sku: 'CAM-1', posItemId: 77, stockQuantity: 10 });
});
test.after(async () => { if (ctx) await ctx.close(); });
let n = 0;
const order = (items, extra = {}) => ctx.api('POST', '/api/orders', { ip: `50.0.0.${++n}`, body: { customerName: 'عميل', customerPhone: '01012345678', customerAddress: 'القاهرة', paymentMethod: 'cash', deliveryMethod: 'pickup', items, ...extra } });

test('M1: operator payloads in order items are rejected with 400', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  for (const items of [
    [{ sku: { $ne: null }, quantity: 1 }],
    [{ productId: { $ne: null }, quantity: 1 }],
    [{ posItemId: { $gt: 0 }, quantity: 1 }],
    [{ productId: [prod._id.toString()], quantity: 1 }],
    [{ sku: ['CAM-1'], quantity: 1 }],
    [{ productId: 'not-an-object-id', quantity: 1 }],
    [{ posItemId: -4, quantity: 1 }],
    [{ productId: prod._id.toString(), variant: { value: { $ne: 1 } }, quantity: 1 }],
    ['string-item'], [null]
  ]) {
    const r = await order(items);
    assert.equal(r.status, 400, JSON.stringify(items));
  }
  assert.equal(await ctx.models.Order.countDocuments(), 0);
});

test('M1: dollar / dotted keys are stripped from body and query; normal orders still work', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const byId = await order([{ productId: prod._id.toString(), quantity: 2 }]);
  assert.equal(byId.status, 200, byId.text);
  assert.equal(byId.json.subtotal, 1000);
  const bySku = await order([{ sku: 'CAM-1', quantity: 1 }]);
  assert.equal(bySku.status, 200, bySku.text);
  const byPos = await order([{ posItemId: '77', quantity: 1 }]);
  assert.equal(byPos.status, 200, byPos.text);
  // injected keys next to valid data are dropped, not executed
  const r = await ctx.api('GET', '/api/orders/track?orderNumber[$ne]=x&phone[$ne]=y', { ip: '50.1.0.1' });
  assert.ok([400, 404].includes(r.status), String(r.status));
  const notify = await ctx.api('POST', '/api/stock-notify', { ip: '50.1.0.2', body: { productId: { $ne: null }, phone: '01012345678' } });
  assert.equal(notify.status, 400);
});
