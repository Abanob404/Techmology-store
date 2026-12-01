'use strict';
// v2.9.13: a product is reachable at /products/<product-name>, the same URL the address bar
// shows and the one that gets shared. Category links (/products/<section>) and old /p/ links
// must keep working, and the two must never clash.
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/server');

let ctx;
test.before(async () => {
  ctx = await boot('product_urls');
  if (!ctx) return;
  const { Product } = ctx.models;
  await Product.create([
    { title: 'Camera Mercusys 2M MC200', category: 'أنظمة مراقبة', price: 950, stockQuantity: 4, image: 'https://res.cloudinary.com/demo/image/upload/v1/cam.webp', sku: 'MC200' },
    { title: 'لابتوب Dell Inspiron 15', category: 'لابتوبات', price: 25000, stockQuantity: 2, image: 'https://res.cloudinary.com/demo/image/upload/v1/lap.webp', sku: 'DEL15' },
    { title: 'كابل HDMI', category: 'إكسسوارات', price: 55, stockQuantity: 9, image: 'https://res.cloudinary.com/demo/image/upload/v1/cable.webp', sku: 'HDMI1' },
    { title: 'كرتونة تغليف', category: 'إكسسوارات', price: 10, stockQuantity: 9, image: 'https://res.cloudinary.com/demo/image/upload/v1/box.webp', sku: 'BOX-A' },
    { title: 'كرتونة تغليف', category: 'إكسسوارات', price: 12, stockQuantity: 9, image: 'https://res.cloudinary.com/demo/image/upload/v1/box2.webp', sku: 'BOX-B' },
    { title: 'منتج مخفي', category: 'إكسسوارات', price: 99, stockQuantity: 1, image: 'https://res.cloudinary.com/demo/image/upload/v1/hidden.webp', sku: 'HID1', isHidden: true }
  ]);
});
test.after(async () => { if (ctx) await ctx.close(); });

const titleOf = (html) => (html.match(/<title>(.*?)<\/title>/s) || [])[1] || '';
const canonicalOf = (html) => (html.match(/<link rel="canonical" href="(.*?)">/) || [])[1] || '';
const sharedIdOf = (html) => (html.match(/window\.__SHARED_PRODUCT_ID__="([a-f0-9]{24})"/) || [])[1] || '';

test('a product name after /products opens that product with its own meta', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const r = await ctx.api('GET', '/products/camera-mercusys-2m-mc200');
  assert.equal(r.status, 200);
  assert.ok(sharedIdOf(r.text), 'page should carry the resolved product id');
  assert.match(titleOf(r.text), /Camera Mercusys 2M MC200/);
  assert.equal(canonicalOf(r.text), ctx.baseUrl.replace('http://','https://') + '/products/camera-mercusys-2m-mc200');
  // The catalog stays behind the modal: no standalone product route.
  assert.ok(!/__DIRECT_PRODUCT_MODE__/.test(r.text));
  // A share of this link must show the product, not the generic catalog card.
  assert.match(r.text, /property="og:title" content="Camera Mercusys 2M MC200/);
});

test('arabic-only product names get a latin slug that resolves', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const r = await ctx.api('GET', '/products/hdmi');
  assert.equal(r.status, 200);
  assert.ok(sharedIdOf(r.text), 'transliterated slug should resolve the product');
  assert.match(titleOf(r.text), /كابل HDMI/);
});

test('category links keep their own page and never resolve as products', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const laptops = await ctx.api('GET', '/products/laptops');
  assert.equal(laptops.status, 200);
  assert.equal(sharedIdOf(laptops.text), '');
  assert.equal(canonicalOf(laptops.text), ctx.baseUrl.replace('http://','https://') + '/products/laptops');
  assert.match(titleOf(laptops.text), /لابتوبات/);

  const offers = await ctx.api('GET', '/products/offers');
  assert.equal(offers.status, 200);
  assert.equal(sharedIdOf(offers.text), '');
});

test('an unknown name falls back to the normal catalog', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const r = await ctx.api('GET', '/products/this-product-does-not-exist');
  assert.equal(r.status, 200);
  assert.equal(sharedIdOf(r.text), '');
  assert.match(titleOf(r.text), /المنتجات/);
});

test('duplicate product names use the short ref suffix', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const { Product } = ctx.models;
  const boxB = await Product.findOne({ sku: 'BOX-B' }).lean();
  const r = await ctx.api('GET', '/products/krtwna-tghlyf/BOX-B');
  assert.equal(r.status, 200);
  assert.equal(sharedIdOf(r.text), String(boxB._id));
  assert.match(titleOf(r.text), /كرتونة تغليف/);
  assert.equal(canonicalOf(r.text), ctx.baseUrl.replace('http://','https://') + '/products/krtwna-tghlyf/BOX-B');
});

test('hidden products and old /p/ links behave as before', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const hidden = await ctx.api('GET', '/products/mntj-mkhfy');
  assert.equal(hidden.status, 200);
  assert.equal(sharedIdOf(hidden.text), '');

  const { Product } = ctx.models;
  const cam = await Product.findOne({ sku: 'MC200' }).lean();
  const old = await ctx.api('GET', '/p/camera-mercusys-2m-mc200');
  assert.equal(old.status, 200);
  assert.equal(sharedIdOf(old.text), String(cam._id));
  assert.ok(/__DIRECT_PRODUCT_MODE__=true/.test(old.text), 'old /p/ links stay standalone product pages');
  // ...but they point search engines at the catalog URL.
  assert.equal(canonicalOf(old.text), ctx.baseUrl.replace('http://','https://') + '/products/camera-mercusys-2m-mc200');
});

test('sitemap lists catalog product links, not /p/ links', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const r = await ctx.api('GET', '/sitemap.xml');
  assert.equal(r.status, 200);
  assert.match(r.text, /\/products\/camera-mercusys-2m-mc200</);
  assert.match(r.text, /\/products\/laptops</);
  assert.ok(!/\/p\//.test(r.text));
});
