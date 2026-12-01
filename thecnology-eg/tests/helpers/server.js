// Boots the real Express app against a throwaway MongoDB database.
// DB source (first match): MONGODB_TEST_URI env var -> mongodb-memory-server (if installed).
// No Cloudinary / Atlas / production secrets are used.
const crypto = require('crypto');
const http = require('http');
const path = require('path');

async function resolveMongoUri() {
  if (process.env.MONGODB_TEST_URI) return process.env.MONGODB_TEST_URI;
  try {
    const { MongoMemoryReplSet } = require('mongodb-memory-server');
    const repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    resolveMongoUri.repl = repl;
    return repl.getUri();
  } catch (e) {
    return null;
  }
}

function dbUri(base, name) {
  const u = new URL(base);
  u.pathname = `/${name}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  return u.toString();
}

async function boot(name, extraEnv = {}) {
  const base = await resolveMongoUri();
  if (!base) return null;               // tests call t.skip() when no MongoDB is available
  Object.assign(process.env, {
    NODE_ENV: 'test',
    JWT_SECRET: crypto.randomBytes(32).toString('hex'),
    MONGODB_URI: dbUri(base, `t_${name}`),
    ADMIN_USERNAME: 'owner',
    ADMIN_PASSWORD: 'OwnerPassw0rd!!',
    CRON_SECRET: crypto.randomBytes(24).toString('hex'),
    POS_API_KEY: crypto.randomBytes(24).toString('hex'),
    ADMIN_2FA_ENFORCE: 'off',            // mandatory 2FA (R3) is switched off for generic tests; r3 test turns it on
    CLOUDINARY_CLOUD_NAME: '', CLOUDINARY_API_KEY: '', CLOUDINARY_API_SECRET: '',
    ...extraEnv
  });
  const app = require(path.join(__dirname, '../../server/index.js'));
  // Use the SAME mongoose instance that server/index.js uses (server/node_modules).
  const mongoose = require(require.resolve('mongoose', { paths: [path.join(__dirname, '../../server')] }));
  await app.__internals.ensureDBConnection();
  const server = http.createServer(app);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  async function api(method, url, { token, body, headers = {}, form, ip } = {}) {
    const h = { ...headers };
    if (ip) h['X-Forwarded-For'] = ip;   // simulate a distinct client IP (rate-limiter tests)
    if (token) h.Authorization = `Bearer ${token}`;
    let payload;
    if (form) payload = form; else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = typeof body === 'string' ? body : JSON.stringify(body); }
    const res = await fetch(baseUrl + url, { method, headers: h, body: payload });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, json, text, headers: res.headers };
  }
  async function login(username = 'owner', password = 'OwnerPassw0rd!!', headers = {}, ip) {
    return api('POST', '/api/admin/login', { body: { username, password }, headers, ip });
  }
  async function close() {
    if (server.closeAllConnections) server.closeAllConnections();
    await new Promise(r => server.close(r));
    await mongoose.connection.dropDatabase().catch(() => null);
    await mongoose.disconnect();
    if (resolveMongoUri.repl) await resolveMongoUri.repl.stop();
  }
  return { app, mongoose, models: mongoose.models, api, login, close, baseUrl, internals: app.__internals };
}
module.exports = { boot };
