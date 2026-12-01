const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('../helpers/server');

let ctx;
test.before(async () => { ctx = await boot('m5'); });
test.after(async () => { if (ctx) await ctx.close(); });

test('M5: new order numbers have a 6-digit random part, existing orders still track, 11th request is 429', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api, models } = ctx;
  const prod = await models.Product.create({ title: 'p', category: 'c', price: 10, image: '/a.png', stockQuantity: 5 });
  const o = await api('POST', '/api/orders', { ip: '70.0.0.1', body: { customerName: 'عميل', customerPhone: '01012345678', customerAddress: 'x', paymentMethod: 'cash', deliveryMethod: 'pickup', items: [{ productId: String(prod._id), quantity: 1 }] } });
  assert.equal(o.status, 200, o.text);
  assert.match(o.json.orderNumber, /^WEB-\d{14}-\d{6}$/);
  await models.Order.create({ orderNumber: 'WEB-20250101000000-1234', customerName: 'old', customerPhone: '01099999999', customerAddress: 'x', subtotal: 1, total: 1, items: [] });
  const ip = '70.0.0.2';
  const ok = await api('GET', '/api/orders/track?orderNumber=WEB-20250101000000-1234&phone=01099999999', { ip });
  assert.equal(ok.status, 200);
  const miss = await api('GET', '/api/orders/track?orderNumber=WEB-20250101000000-1234&phone=01000000000', { ip });
  const missRet = await api('GET', '/api/returns/track?returnNumber=RET-X-123456&phone=01000000000', { ip });
  assert.equal(miss.status, 404); assert.equal(missRet.status, 404);
  assert.equal(miss.json.message, missRet.json.message, 'same generic message for orders and returns');
  const statuses = [];
  for (let i = 0; i < 8; i++) statuses.push((await api('GET', `/api/orders/track?orderNumber=X${i}&phone=01000000000`, { ip })).status);
  assert.equal(statuses.slice(-1)[0], 429);              // 3 requests above + 7 here = 10 allowed, the 11th is blocked
  assert.equal(statuses.filter(s => s === 429).length, 1);
});

test('M5: return numbers use a 6-digit random part', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { api, models } = ctx;
  await models.Order.create({ orderNumber: 'WEB-20250101000000-5555', customerName: 'a', customerPhone: '01011112222', customerAddress: 'x', subtotal: 1, total: 1, posInvoiceId: 'INV-1', items: [{ title: 't', quantity: 1, price: 1, lineTotal: 1 }] });
  const r = await api('POST', '/api/returns', { ip: '70.0.0.3', body: { orderNumber: 'WEB-20250101000000-5555', phone: '01011112222', reason: 'عيب', type: 'return' } });
  assert.equal(r.status, 201, r.text);
  assert.match(r.json.returnNumber, /^RET-[0-9A-Z]+-\d{6}$/);
});
