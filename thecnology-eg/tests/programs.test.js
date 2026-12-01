const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/server');

let ctx, owner, limited;
test.before(async () => {
  ctx = await boot('programs');
  if (!ctx) return;
  const { models, internals, api } = ctx;
  await models.AdminUser.create({ username: 'viewer1', password: internals.hashPassword('ViewerPass123'), role: 'مخصص', roleKey: 'custom', permissions: ['view_reports'] });
  await models.AdminUser.create({ username: 'editor1', password: internals.hashPassword('EditorPass123'), role: 'مخصص', roleKey: 'custom', permissions: ['edit_product'] });
  owner = (await ctx.login()).json.token;
  limited = {
    viewer: (await ctx.login('viewer1', 'ViewerPass123')).json.token,
    editor: (await ctx.login('editor1', 'EditorPass123')).json.token
  };
});
test.after(async () => { if (ctx) await ctx.close(); });

test('programs: seeded Technology POS is public, empty links stay empty, no credentials', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const r = await ctx.api('GET', '/api/programs');
  assert.equal(r.status, 200);
  const p = r.json.programs.find(x => x.slug === 'technology-pos');
  assert.ok(p);
  assert.equal(p.features.length, 10);
  assert.equal(p.images.length, 0); // v2.9.4: images come only from admin uploads
  assert.equal(p.hasDownload, false);
  assert.equal(p.trialCode, '');
  assert.equal(p.videoId, '');
  assert.ok(!/admin123|TRIAL-3D/i.test(JSON.stringify(r.json)));
  assert.ok(p.whatsappUrl.startsWith('https://wa.me/'));
  assert.ok(!('downloadUrl' in p));
  const d = await ctx.api('GET', '/api/programs/technology-pos/download');
  assert.equal(d.status, 404);
});
test('programs: admin permissions mirror products', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  assert.equal((await ctx.api('GET', '/api/admin/programs')).status, 401);
  assert.equal((await ctx.api('GET', '/api/admin/programs', { token: limited.viewer })).status, 403);
  assert.equal((await ctx.api('GET', '/api/admin/programs', { token: limited.editor })).status, 200);
  assert.equal((await ctx.api('POST', '/api/admin/programs', { token: limited.editor, body: { name: 'x' } })).status, 403);
  assert.equal((await ctx.api('DELETE', '/api/admin/programs/000000000000000000000000', { token: limited.editor })).status, 403);
});
test('programs: create, validate URLs, redirect download, hide, reorder, delete', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  let r = await ctx.api('POST', '/api/admin/programs', { token: owner, body: { name: 'Shop Site', type: 'website', demoUrl: 'javascript:alert(1)' } });
  assert.equal(r.status, 400);
  r = await ctx.api('POST', '/api/admin/programs', { token: owner, body: { name: 'Shop Site', type: 'website', downloadUrl: 'http://insecure.example/a.exe' } });
  assert.equal(r.status, 400);
  r = await ctx.api('POST', '/api/admin/programs', { token: owner, body: { name: 'Shop <b>Site</b>', type: 'website', demoUrl: 'https://demo.example.com/', features: 'a\nb', images: [{ url: 'data:image/png;base64,AAA' }] } });
  assert.equal(r.status, 400);
  r = await ctx.api('POST', '/api/admin/programs', { token: owner, body: { name: 'Shop Site', type: 'website', demoUrl: 'https://demo.example.com/', features: 'a\nb' } });
  assert.equal(r.status, 201);
  const site = r.json;
  assert.equal(site.slug, 'shop-site');
  assert.equal((await ctx.api('GET', '/api/programs?type=website')).json.programs.length, 5);
  assert.equal((await ctx.api('GET', '/api/programs?type=software')).json.programs.length, 1);
  r = await ctx.api('PUT', `/api/admin/programs/${site._id}`, { token: owner, body: { videoUrl: 'https://example.com/v' } });
  assert.equal(r.status, 400);
  r = await ctx.api('PUT', '/api/admin/programs/' + (await ctx.models.Program.findOne({ slug: 'technology-pos' }))._id, { token: owner, body: { downloadUrl: 'https://github.com/o/r/releases/download/v1/Setup.exe', videoUrl: 'https://youtu.be/ljgpFmL-bPg' } });
  assert.equal(r.status, 200);
  const dl = await fetch(ctx.baseUrl + '/api/programs/technology-pos/download', { redirect: 'manual' });
  assert.equal(dl.status, 302);
  assert.equal(dl.headers.get('location'), 'https://github.com/o/r/releases/download/v1/Setup.exe');
  const pub = (await ctx.api('GET', '/api/programs/technology-pos')).json;
  assert.equal(pub.videoId, 'ljgpFmL-bPg');
  assert.equal(pub.hasDownload, true);
  assert.ok(!JSON.stringify(pub).includes('github.com'));
  const all = (await ctx.api('GET', '/api/admin/programs', { token: owner })).json;
  assert.equal(all.find(x => x.slug === 'technology-pos').downloadCount, 1);
  r = await ctx.api('PUT', '/api/admin/programs/reorder', { token: owner, body: { ids: [site._id, all.find(x => x.slug === 'technology-pos')._id] } });
  assert.equal(r.status, 200);
  assert.equal((await ctx.api('GET', '/api/programs')).json.programs[0].slug, 'shop-site');
  await ctx.api('PUT', `/api/admin/programs/${site._id}`, { token: owner, body: { hidden: true } });
  assert.equal((await ctx.api('GET', '/api/programs/shop-site')).status, 404);
  assert.equal((await ctx.api('DELETE', `/api/admin/programs/${site._id}`, { token: owner })).status, 200);
  // deleting the seed does not bring it back
  await ctx.api('DELETE', `/api/admin/programs/${all.find(x => x.slug === 'technology-pos')._id}`, { token: owner });
  assert.equal((await ctx.api('GET', '/api/programs')).json.programs.length, 4);
});

test('programs v2.8.1: page routes, trial login, offer/discount, coupon, countdown expiry, per-platform downloads', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  for (const u of ['/programs', '/programs/', '/programs/technology-pos', '/programs/anything-else/']) {
    const r = await fetch(ctx.baseUrl + u);
    assert.equal(r.status, 200, u);
    assert.match(r.headers.get('content-type'), /text\/html/);
  }
  assert.match(await (await fetch(ctx.baseUrl + '/programs/technology-pos')).text(), /programs\.js/);
  const id = (await ctx.models.Program.create({ slug: 'offer-test', name: 'Offer Test', order: 99 }))._id;
  const put = body => ctx.api('PUT', `/api/admin/programs/${id}`, { token: owner, body });
  let r = await put({ oldPrice: 100, price: 150 });
  assert.equal(r.status, 400);
  r = await put({ price: 'abc' });
  assert.equal(r.status, 400);
  r = await put({ couponPercent: 150 });
  assert.equal(r.status, 400);
  r = await put({ price: 1500, oldPrice: 2500, offerLabel: 'عرض', trialUsername: 'demo', trialPassword: 'demo123', couponCode: 'tech 20', couponPercent: 20, badges: 'دعم فني\nتحديثات', offerEndsAt: new Date(Date.now() + 864e5).toISOString(),
    downloads: [{ platform: 'windows', url: 'https://github.com/o/r/releases/download/v1/Setup.exe' }, { platform: 'android', url: 'https://github.com/o/r/releases/download/v1/app.apk' }, { platform: 'toaster', url: 'https://x.example/a' }, { platform: 'web', url: 'javascript:1' }].slice(0, 2) });
  assert.equal(r.status, 200);
  assert.equal((await put({ downloads: [{ platform: 'web', url: 'http://insecure.example/' }] })).status, 400);
  let p = (await ctx.api('GET', '/api/programs/offer-test')).json;
  assert.equal(p.price, 1500); assert.equal(p.oldPrice, 2500); assert.equal(p.discountPercent, 40);
  assert.equal(p.trialUsername, 'demo'); assert.equal(p.trialPassword, 'demo123');
  assert.equal(p.couponCode, 'TECH20'); assert.deepEqual(p.badges, ['دعم فني', 'تحديثات']);
  assert.deepEqual(p.downloads.map(d => d.platform), ['windows', 'android']);
  assert.ok(decodeURIComponent(p.whatsappUrl).includes('TECH20'));
  assert.ok(!JSON.stringify(p).includes('github.com'));
  let d = await fetch(ctx.baseUrl + '/api/programs/offer-test/download?p=android', { redirect: 'manual' });
  assert.equal(d.status, 302); assert.equal(d.headers.get('location'), 'https://github.com/o/r/releases/download/v1/app.apk');
  d = await fetch(ctx.baseUrl + '/api/programs/offer-test/download', { redirect: 'manual' });
  assert.equal(d.headers.get('location'), 'https://github.com/o/r/releases/download/v1/Setup.exe');
  d = await fetch(ctx.baseUrl + '/api/programs/offer-test/download?p=macos', { redirect: 'manual' });
  assert.equal(d.status, 404);
  // expired offer: price stays, old price / label / coupon disappear
  await put({ offerEndsAt: new Date(Date.now() - 1000).toISOString() });
  p = (await ctx.api('GET', '/api/programs/offer-test')).json;
  assert.equal(p.price, 1500); assert.equal(p.oldPrice, 0); assert.equal(p.discountPercent, 0); assert.equal(p.couponCode, ''); assert.equal(p.offerLabel, '');
  // legacy downloadUrl still works as Windows
  await put({ downloads: [], downloadUrl: 'https://github.com/o/r/releases/download/v1/old.exe' });
  p = (await ctx.api('GET', '/api/programs/offer-test')).json;
  assert.deepEqual(p.downloads.map(x => x.platform), ['windows']);
});
