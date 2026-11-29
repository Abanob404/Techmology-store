const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('../helpers/server');

let ctx;
test.before(async () => { ctx = await boot('m4'); });
test.after(async () => { if (ctx) await ctx.close(); });

test('M4: hostile product fields stay inert in the server-rendered product page', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const evil = '</script><img src=x onerror=alert(1)>';
  const p = await ctx.models.Product.create({
    title: evil + ' $& $\' end', category: 'c', price: 10, image: 'https://res.cloudinary.com/x/a.webp',
    description: [evil], sku: 'S"><b>', publicBrand: evil, seoDescription: '"><script>alert(2)</script>'
  });
  const r = await ctx.api('GET', `/p/${p._id}`, { ip: '60.0.0.1' });
  assert.equal(r.status, 200);
  const html = r.text;
  assert.ok(html.includes('\\u003c/script\\u003e'), 'JSON-LD uses \\u003c escapes');
  assert.ok(!html.includes('</script><img src=x'), 'raw closing tag never appears');
  assert.ok(!html.includes('<img src=x onerror'), 'no raw injected element');
  assert.ok(!/<script>alert\(2\)/.test(html));
  // the <title> shows the text escaped, and "$&" / "$'" in titles are not expanded by String.replace
  assert.match(html, /<title>&lt;\/script&gt;&lt;img src=x onerror=alert\(1\)&gt; \$&amp; \$&#39; end \| TECHNOLOGY<\/title>/);
  // ld+json block must still be valid JSON
  const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1];
  assert.equal(JSON.parse(ld).name, p.title);
});
