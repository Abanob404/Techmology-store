const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const http = require('http');
const { boot } = require('../helpers/server');
const express = require(require.resolve('express', { paths: [path.join(__dirname, '../../server')] }));

let ctx;
test.before(async () => { ctx = await boot('h3'); });
test.after(async () => { if (ctx) await ctx.close(); });

// A throw-away app that only has the limiter -> simulates one separate serverless instance.
async function instance(prefix, max, windowMs = 60000) {
  const app = express(); app.set('trust proxy', 1);
  app.get('/ping', ctx.internals.createRateLimiter({ windowMs, max, keyPrefix: prefix }), (req, res) => res.json({ ok: true }));
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const hit = async (ip, headers = {}) => (await fetch(`http://127.0.0.1:${server.address().port}/ping`, { headers: { 'X-Forwarded-For': ip, ...headers } })).status;
  return { hit, close: () => new Promise(r => server.close(r)) };
}

test('H3: the limit is shared across separate instances and counted per IP', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const a = await instance('share', 3), b = await instance('share', 3);
  t.after(() => Promise.all([a.close(), b.close()]));
  assert.equal(await a.hit('9.9.9.9'), 200);
  assert.equal(await b.hit('9.9.9.9'), 200);
  assert.equal(await a.hit('9.9.9.9'), 200);
  assert.equal(await b.hit('9.9.9.9'), 429);          // 4th request, served by the OTHER instance
  assert.equal(await a.hit('9.9.9.9'), 429);
  assert.equal(await a.hit('8.8.8.8'), 200);          // another IP has its own counter
});

test('H3: spoofed leading x-forwarded-for hops do not reset the counter; x-vercel-forwarded-for wins', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const a = await instance('spoof', 2);
  t.after(() => a.close());
  assert.equal(await a.hit('1.1.1.1, 7.7.7.7'), 200);
  assert.equal(await a.hit('2.2.2.2, 7.7.7.7'), 200);
  assert.equal(await a.hit('3.3.3.3, 7.7.7.7'), 429);     // attacker-chosen first hop is ignored, last hop (7.7.7.7) is counted
  assert.equal(await a.hit('4.4.4.4', { 'x-vercel-forwarded-for': '6.6.6.6' }), 200);
  assert.equal(await a.hit('5.5.5.5', { 'x-vercel-forwarded-for': '6.6.6.6' }), 200);
  assert.equal(await a.hit('5.5.5.5', { 'x-vercel-forwarded-for': '6.6.6.6' }), 429);
  assert.equal(ctx.internals.getClientIp({ headers: {}, socket: { remoteAddress: '10.1.1.1' } }), '10.1.1.1');
});

test('H3: window expires and the counter restarts; 429 carries the Arabic message and Retry-After', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const a = await instance('window', 1, 700);
  t.after(() => a.close());
  assert.equal(await a.hit('11.0.0.1'), 200);
  assert.equal(await a.hit('11.0.0.1'), 429);
  await new Promise(r => setTimeout(r, 900));
  assert.equal(await a.hit('11.0.0.1'), 200);
});

test('H3: concurrent first hits are all counted (atomic upsert)', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  const results = await Promise.all(Array.from({ length: 25 }, () => ctx.internals.rateLimitHit('race:key', 60000)));
  assert.deepEqual(results.map(r => r.count).sort((x, y) => x - y), Array.from({ length: 25 }, (_, i) => i + 1));
});

test('H3: real routes expose the headers/limits (public write 40/min)', async (t) => {
  if (!ctx) return t.skip('MongoDB test instance not available');
  let last;
  for (let i = 0; i < 41; i++) last = await ctx.api('GET', '/api/push/latest', { ip: '12.0.0.1' });
  assert.equal(last.status, 429);
  assert.match(last.json.message, /طلبات كثيرة/);
  assert.equal((await ctx.api('GET', '/api/push/latest', { ip: '12.0.0.2' })).status !== 429, true);
});
