const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('../helpers/server');

let ctx, token;
test.before(async () => { ctx = await boot('c5'); if (ctx) token = (await ctx.login('owner', 'OwnerPassw0rd!!', {}, '10.5.0.1')).json.token; });
test.after(async () => { if (ctx) await ctx.close(); });
const post = (url, body, ip = '10.5.1.1') => ctx.api('POST', url, { body, ip });

test('C5: /api/analytics/track only accepts whitelisted types, ObjectId productIds and clean page names', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const good = 'a'.repeat(24).replace(/a/g, 'b');
  assert.equal((await post('/api/analytics/track', { type: 'views', productId: good, productTitle: '<img src=x onerror=alert(1)>Phone' })).status, 200);
  assert.equal((await post('/api/analytics/track', { type: 'page_visit', page: 'index.html' })).status, 200);
  for (const bad of [
    { type: '__proto__', productId: good }, { type: 'constructor', productId: good }, { type: 'total_visits', productId: good },
    { type: 'views', productId: 'x.y' }, { type: 'views', productId: '$where' }, { type: 'views', productId: '<script>' },
    { type: 'page_visit', page: '<script>alert(1)</script>' }, { type: 'page_visit', page: '../../etc' }, { type: 'page_visit', page: 'a'.repeat(200) },
    { type: 'nope' }
  ]) assert.equal((await post('/api/analytics/track', bad)).status, 400, JSON.stringify(bad));
  const doc = await ctx.models.Analytics.findOne({ key: 'main' }).lean();
  assert.deepEqual(Object.keys(doc.views), [good]);
  assert.ok(!/[<>]/.test(doc.views[good].title));
  assert.deepEqual(Object.keys(doc.page_visits), ['index.html']);
});

test('C5: visitor/event inputs are stripped of markup and metadata keys are safe', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const xss = '"><img src=x onerror=alert(1)>';
  let r = await post('/api/analytics/visitor', { visitorId: 'v1', sessionId: 's1', utmSource: xss, utmMedium: xss, utmCampaign: xss, shareSource: xss, referrer: `https://e.com/?q=${xss}`, landingPage: `/x${xss}`, page: `/x${xss}`, device: xss, browser: xss }, '10.5.2.1');
  assert.equal(r.status, 200, r.text);
  const sess = await ctx.models.VisitorSession.findOne({ sessionId: 's1' }).lean();
  const vis = await ctx.models.Visitor.findOne({ visitorId: 'v1' }).lean();
  for (const doc of [sess, vis]) {
    for (const f of ['utmSource', 'utmMedium', 'utmCampaign', 'shareSource']) assert.ok(/^[A-Za-z0-9 _.:/-]*$/.test(doc[f]), `${f}: ${doc[f]}`);   // token fields: strict charset
    for (const f of ['referrer', 'device', 'browser']) assert.ok(!/[<>]/.test(doc[f]), `${f}: ${doc[f]}`);                                        // free text: no tags
  }
  assert.ok(!/[<>]/.test(sess.entryPage) && !/[<>]/.test(sess.exitPage));
  r = await post('/api/analytics/event', { visitorId: 'v1', sessionId: 's1', type: 'search', metadata: { ok: 'x<b>', n: 5, '$ne': 1, 'a.b': 2, nested: { z: 1 } } }, '10.5.2.2');
  assert.equal(r.status, 200);
  const ev = await ctx.models.VisitorEvent.findOne({ sessionId: 's1' }).lean();
  assert.deepEqual(ev.metadata, { ok: 'xb', n: 5 });
});

test('C5: category names are sanitized on create and rename', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  let r = await ctx.api('POST', '/api/categories', { token, body: { name: '<script>alert(1)</script>شبكات' } });
  assert.equal(r.status, 201);
  assert.ok(!/[<>]/.test(r.json.name));
  r = await ctx.api('PUT', '/api/categories/rename', { token, body: { oldCategory: r.json.name, newCategory: '<img src=x onerror=1>كاميرات' } });
  assert.equal(r.status, 200);
  assert.equal(await ctx.models.Category.countDocuments({ name: /[<>]/ }), 0);
});
