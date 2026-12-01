const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { boot } = require('../helpers/server');

// Minimal fake of the Upstash Redis REST /pipeline endpoint (INCR, PEXPIRE NX, PTTL, GET) to exercise the Upstash code path.
function fakeUpstash() {
  const store = new Map(); const calls = [];
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', c => body += c); req.on('end', () => {
      calls.push({ url: req.url, auth: req.headers.authorization });
      const out = JSON.parse(body).map(([cmd, key, arg]) => {
        const now = Date.now(); let e = store.get(key); if (e && e.exp <= now) { store.delete(key); e = null; }
        if (cmd === 'INCR') { e = e || { n: 0, exp: Infinity }; e.n++; store.set(key, e); return { result: e.n }; }
        if (cmd === 'PEXPIRE') { if (e && e.exp === Infinity) { e.exp = now + Number(arg); return { result: 1 }; } return { result: 0 }; }
        if (cmd === 'PTTL') return { result: e ? Math.max(0, e.exp - now) : -2 };
        if (cmd === 'GET') return { result: e ? String(e.n) : null };
        return { error: 'unsupported' };
      });
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(out));
    });
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, calls, url: `http://127.0.0.1:${server.address().port}` })));
}

let ctx, fake;
test.before(async () => {
  fake = await fakeUpstash();
  ctx = await boot('h3u', { UPSTASH_REDIS_REST_URL: fake.url, UPSTASH_REDIS_REST_TOKEN: 'test-token' });
});
test.after(async () => { if (ctx) await ctx.close(); if (fake) fake.server.close(); });

test('H3: with UPSTASH_* configured the shared counter lives in Redis (not in Mongo)', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const r1 = await ctx.internals.rateLimitHit('up:key', 60000);
  const r2 = await ctx.internals.rateLimitHit('up:key', 60000);
  assert.deepEqual([r1.count, r2.count], [1, 2]);
  assert.equal(await ctx.internals.rateLimitPeek('up:key'), 2);
  assert.ok(fake.calls.length >= 3 && fake.calls.every(c => c.auth === 'Bearer test-token' && c.url === '/pipeline'));
  assert.equal(await ctx.mongoose.connection.collection('ratelimits').countDocuments({ _id: 'up:key' }), 0);
});
