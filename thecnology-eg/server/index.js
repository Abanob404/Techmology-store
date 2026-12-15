const express = require('express');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const cors = require('cors');
const cloudinary = require('cloudinary').v2;
const fileUpload = require('express-fileupload');
const serverless = require('serverless-http'); // تم تصحيح المكتبة للـ Serverless
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { isMissingProductImage, buildMissingProductImageFilter, escapeMongoRegex, pageNumber } = require('./missing-image-utils');
require('dotenv').config();

const app = express();

// Middleware + V8 security hardening
const DEFAULT_ALLOWED_ORIGINS = [
  'https://technology-store-eg.vercel.app',
  'http://localhost:3000', 'http://localhost:5000', 'http://127.0.0.1:5000'
];
const EXTRA_ALLOWED_ORIGINS = String(process.env.CORS_ORIGINS || '').split(',').map(v => v.trim()).filter(Boolean);
const RUNTIME_VERCEL_ORIGINS = [process.env.VERCEL_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL].filter(Boolean).map(v => String(v).startsWith('http') ? String(v) : `https://${v}`);
const ALLOWED_ORIGINS = new Set([...DEFAULT_ALLOWED_ORIGINS, ...EXTRA_ALLOWED_ORIGINS, ...RUNTIME_VERCEL_ORIGINS]);
function isAllowedOrigin(origin) {
  if (!origin) return true;
  // R5: explicit allow-list only (no wildcard subdomains). Add more with the CORS_ORIGINS env var (comma separated).
  return ALLOWED_ORIGINS.has(origin);
}
app.use(cors({
  origin(origin, cb) { cb(null, isAllowedOrigin(origin)); },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-api-key', 'X-Api-Key', 'x-pos-api-key'],
  credentials: false,
  maxAge: 86400
}));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self)');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  if (req.path.startsWith('/api/admin') || req.path === '/api/analytics' || req.path.startsWith('/api/analytics/visitors') || req.path.startsWith('/api/analytics/sessions')) res.setHeader('Cache-Control', 'no-store');
  next();
});
// R6: same Content-Security-Policy as vercel.json for every non-API response (SSR pages). Keep both in sync (tests check it).
const CSP_ENFORCED = "object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";
const CSP_REPORT_ONLY = "default-src 'self'; script-src 'self' 'sha256-ScVb72Sg6EBPa4qyujF5+vD3s3Kw2hs3DRh6W7LqCNI=' 'sha256-ue4f6ZcWEmrvu+XUi174Zdo2Udu9gyKnHv2UN/Dwjb8=' 'sha256-BV6k9mBELq80ftrAGlnCVgCKMBh46EtoKkt3liinuOE=' 'sha256-swaDEOTl1huX9vB1+TotLXnSuw6XUpyn+1bu3gGhdxc=' 'sha256-IDhfce09i+vddJDk0Q/NErmwCXCtfVZRXp+MxXmOomY=' 'sha256-mJDbouy0BJebtYjlPdgRZW96/MzcYeqJZmDPN0vbl/s=' 'sha256-lgV9J511rqD+HD9bHlobPAkjj+hq8+dbs0J6GParStA=' 'sha256-IUyHcdbhLk89sArj3+qYxOZapdSmd+j9Z3ThKGWRz5I=' 'sha256-wFOYgYzc5ohopEUJtwYhG71Vzgk+q4/dWvzdNhqU7cg=' 'sha256-IVQAX9mtdZ0y3yGbZZKCLhKNzoGxScNmmyfxGBD7Mfc=' https://connect.facebook.net; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https://www.facebook.com https://connect.facebook.net; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; frame-src https://www.youtube-nocookie.com; report-uri /api/csp-report";
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/')) { res.setHeader('Content-Security-Policy', CSP_ENFORCED); res.setHeader('Content-Security-Policy-Report-Only', CSP_REPORT_ONLY); }
  next();
});
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// ---------------------------------------------------------------------------------------------
// H3: rate limiting with a SHARED store (works across serverless instances / cold starts).
//   1) Upstash Redis REST when UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN are set
//   2) otherwise a MongoDB collection (`ratelimits`) with a TTL index and an atomic upsert.
// ---------------------------------------------------------------------------------------------
const UPSTASH_URL = String(process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, '');
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
let rateLimitIndexReady = null;
async function upstashPipeline(commands) {
  const r = await fetch(`${UPSTASH_URL}/pipeline`, { method: 'POST', headers: { Authorization: `Bearer ${UPSTASH_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(commands) });
  if (!r.ok) throw new Error(`upstash ${r.status}`);
  return r.json();
}
async function rateLimitHit(rawKey, windowMs) {
  const key = String(rawKey).slice(0, 220);
  if (UPSTASH_URL && UPSTASH_TOKEN) {
    const out = await upstashPipeline([['INCR', `rl:${key}`], ['PEXPIRE', `rl:${key}`, String(windowMs), 'NX'], ['PTTL', `rl:${key}`]]);
    return { count: Number(out[0]?.result || 0), resetMs: Math.max(0, Number(out[2]?.result || windowMs)) };
  }
  await ensureDBConnection();
  const col = mongoose.connection.collection('ratelimits');
  if (!rateLimitIndexReady) rateLimitIndexReady = col.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(() => null);
  await rateLimitIndexReady;
  const now = new Date(); const fresh = new Date(now.getTime() + windowMs);
  const live = { $gt: [{ $ifNull: ['$expiresAt', new Date(0)] }, now] };
  const pipeline = [{ $set: { count: { $cond: [live, { $add: [{ $ifNull: ['$count', 0] }, 1] }, 1] }, expiresAt: { $cond: [live, '$expiresAt', fresh] } } }];
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await col.findOneAndUpdate({ _id: key }, pipeline, { upsert: true, returnDocument: 'after' });
      const doc = (r && r.value !== undefined) ? r.value : r;
      return { count: Number(doc.count), resetMs: Math.max(0, new Date(doc.expiresAt).getTime() - now.getTime()) };
    } catch (err) {
      if (err && err.code === 11000 && attempt < 2) continue;      // two first-ever hits racing on the upsert
      throw err;
    }
  }
}
async function rateLimitPeek(rawKey) {
  const key = String(rawKey).slice(0, 220);
  if (UPSTASH_URL && UPSTASH_TOKEN) { const out = await upstashPipeline([['GET', `rl:${key}`]]); return Number(out[0]?.result || 0); }
  await ensureDBConnection();
  const doc = await mongoose.connection.collection('ratelimits').findOne({ _id: key });
  return doc && new Date(doc.expiresAt) > new Date() ? Number(doc.count || 0) : 0;
}
function createRateLimiter({ windowMs = 60000, max = 60, keyPrefix = 'generic' } = {}) {
  return async (req, res, next) => {
    let hit;
    try { hit = await rateLimitHit(`${keyPrefix}:${getClientIp(req) || 'unknown'}`, windowMs); }
    catch (err) { console.error('rate-limit store error:', err && err.message); return next(); }   // fail open: never take the shop down because of the limiter
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - hit.count)));
    if (hit.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(hit.resetMs / 1000))));
      return res.status(429).json({ message: 'طلبات كثيرة جداً، حاول مرة أخرى بعد قليل.' });
    }
    next();
  };
}
const publicWriteLimiter = createRateLimiter({ windowMs: 60_000, max: 40, keyPrefix: 'public-write' });
// v2.9.25: machine traffic, not user actions. A page with a bad CSP rule can send a report per
// violation and a busy visitor can send several beacons a minute, so these two get their own
// generous budgets instead of the 40/min public-write one - which was returning 429 and dropping
// the reports and the beacons.
const cspReportLimiter = createRateLimiter({ windowMs: 60_000, max: 300, keyPrefix: 'csp-report' });
const analyticsLimiter = createRateLimiter({ windowMs: 60_000, max: 240, keyPrefix: 'analytics-track' });
const orderLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 12, keyPrefix: 'order' });
const maintenanceLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 8, keyPrefix: 'maintenance' });
const loginLimiter = createRateLimiter({ windowMs: 15 * 60_000, max: 10, keyPrefix: 'admin-login' });
app.use(fileUpload({
  useTempFiles: true,
  tempFileDir: '/tmp/', // مهم جداً لبيئات الـ Serverless مثل Vercel
  limits: { fileSize: 10 * 1024 * 1024, files: 12 },
  abortOnLimit: true
}));
// R4: temp upload files never outlive the request.
app.use((req, res, next) => {
  const cleanup = () => {
    try {
      for (const f of normalizeUploadedFiles(Object.values(req.files || {}).flat())) {
        if (f && f.tempFilePath) fs.unlink(f.tempFilePath, () => {});
      }
    } catch (_) {}
  };
  res.on('finish', cleanup); res.on('close', cleanup);
  next();
});

// M1: strip Mongo operator keys ('$...') and dotted keys from req.body / req.query (express-mongo-sanitize equivalent).
// Mutates in place so it also works with Express versions where req.query is read-only to assignment.
// POS routes are exempt: they are authenticated by the POS key and their payload shape is owned by the POS program.
function stripMongoKeys(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 12) return;
  if (Array.isArray(value)) { value.forEach(v => stripMongoKeys(v, depth + 1)); return; }
  for (const key of Object.keys(value)) {
    if (key.startsWith('$') || key.includes('.')) { delete value[key]; continue; }
    stripMongoKeys(value[key], depth + 1);
  }
}
app.use((req, _res, next) => {
  if (req.path.startsWith('/api/pos')) return next();
  stripMongoKeys(req.body); stripMongoKeys(req.query);
  next();
});

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/webp', 'image/jpeg', 'image/png']);
function normalizeUploadedFiles(fileOrFiles) {
  if (!fileOrFiles) return [];
  return Array.isArray(fileOrFiles) ? fileOrFiles : [fileOrFiles];
}
const MAX_UPLOAD_FILES = 10;
const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
function validateImageFiles(fileOrFiles) {
  const files = normalizeUploadedFiles(fileOrFiles);
  if (files.length > MAX_UPLOAD_FILES) { const err = new Error(`الحد الأقصى ${MAX_UPLOAD_FILES} صور في الطلب الواحد`); err.statusCode = 400; throw err; }
  for (const file of files) {
    // R4: the extension must match the allowed formats too (MIME type and magic bytes are checked below).
    if (!file || !ALLOWED_IMAGE_EXTENSIONS.has(path.extname(String(file.name || '')).toLowerCase())) {
      const err = new Error('امتداد الصورة غير مدعوم. الصيغ المسموحة: WEBP, JPG, PNG');
      err.statusCode = 400;
      throw err;
    }
    if (!file || !ALLOWED_IMAGE_MIME_TYPES.has(String(file.mimetype || '').toLowerCase())) {
      const err = new Error('نوع الصورة غير مدعوم. الصيغ المسموحة: WEBP, JPG, PNG');
      err.statusCode = 400;
      throw err;
    }
    if (Number(file.size || 0) > 10 * 1024 * 1024) {
      const err = new Error('حجم الصورة أكبر من 10 MB');
      err.statusCode = 400;
      throw err;
    }
    // Content signature verification; the client-controlled MIME type is not trusted.
    if (file.tempFilePath) {
      let header = Buffer.alloc(16), fd;
      try { fd = fs.openSync(file.tempFilePath,'r'); fs.readSync(fd,header,0,16,0); }
      finally { if (fd !== undefined) fs.closeSync(fd); }
      const mime=String(file.mimetype||'').toLowerCase();
      const valid = (mime==='image/png' && header.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) ||
        (mime==='image/jpeg' && header[0]===0xff && header[1]===0xd8 && header[2]===0xff) ||
        (mime==='image/webp' && header.toString('ascii',0,4)==='RIFF' && header.toString('ascii',8,12)==='WEBP');
      if (!valid) { const err=new Error('ملف الصورة غير صالح أو لا يطابق الصيغة المعلنة');err.statusCode=400;throw err; }
    }
  }
  return files;
}

// إعدادات Cloudinary لرفع الصور
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

// الاتصال بقاعدة بيانات MongoDB
let connectionPromise = null;
async function ensureDBConnection() {
  if (mongoose.connection.readyState === 1) return; // connected
  if (!connectionPromise) {
    connectionPromise = mongoose.connect(process.env.MONGODB_URI, {
      maxPoolSize: 5,
      serverSelectionTimeoutMS: 15000,
      socketTimeoutMS: 45000,
      connectTimeoutMS: 15000,
      bufferCommands: true
    }).then(async () => {
      console.log('DB Connected Successfully');
      await initDefaultAdmin();
    }).catch(err => {
      connectionPromise = null;
      console.error('DB Connection Error:', err.message);
      throw err;
    });
  }
  await connectionPromise;
}
ensureDBConnection().catch(console.error);


// تعريف موديل مديري النظام (AdminUser Schema)
const adminUserSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  role: { type: String, default: 'محرر' },
  roleKey: { type: String, default: 'custom' },
  permissions: { type: [String], default: [] },
  totpEnabled: { type: Boolean, default: false },
  totpSecret: { type: String, default: '' },
  totpPendingSecret: { type: String, default: '' },
  failedLoginCount: { type: Number, default: 0 },
  lockedUntil: { type: Date, default: null },
  totpFailedCount: { type: Number, default: 0 },
  totpLockedUntil: { type: Date, default: null },
  lastLoginAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now }
});
const AdminUser = mongoose.model('AdminUser', adminUserSchema);

const adminSessionSchema = new mongoose.Schema({
  jti: { type: String, required: true, unique: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'AdminUser', required: true, index: true },
  ip: { type: String, default: '' },
  userAgent: { type: String, default: '' },
  deviceLabel: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
  revokedAt: { type: Date, default: null }
});
const AdminSession = mongoose.model('AdminSession', adminSessionSchema);

// Single-use ticket behind the short-lived token that is issued after the password step.
// The token can ONLY be redeemed once at /api/admin/login/2fa (C1).
const mfaTicketSchema = new mongoose.Schema({
  nonce: { type: String, required: true, unique: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'AdminUser', required: true },
  usedAt: { type: Date, default: null },
  expiresAt: { type: Date, required: true, index: { expires: 0 } }
});
const MfaTicket = mongoose.model('MfaTicket', mfaTicketSchema);

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(storedPassword, suppliedPassword) {
  const stored = String(storedPassword || '');
  const supplied = String(suppliedPassword || '');
  if (!stored.startsWith('scrypt$')) return false; // R2: legacy plain-text comparison removed (all passwords are migrated at startup)
  const parts = stored.split('$');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  try {
    const actual = crypto.scryptSync(supplied, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch (_) {
    return false;
  }
}

// R1: environment validation. Only variable NAMES are ever logged, never values.
const WEAK_SECRET_VALUES = new Set(['secret', 'jwt_secret', 'jwtsecret', 'changeme', 'change-me', 'change_me', 'your-secret', 'your_secret', 'your-secret-key', 'supersecret', 'password', 'admin', 'default', 'test', '123456']);
function isWeakSecret(value, minLength = 32) {
  const v = String(value || '').trim();
  return v.length < minLength || WEAK_SECRET_VALUES.has(v.toLowerCase()) || /^(.)\1+$/.test(v);
}
function getJwtSecret() {
  const secret = String(process.env.JWT_SECRET || '').trim();
  if (!secret) throw new Error('JWT_SECRET غير مضبوط في إعدادات السيرفر');
  // Weak secrets make admin tokens forgeable: refuse to issue or accept any admin token.
  if (isWeakSecret(secret)) throw new Error('JWT_SECRET ضعيف: يجب ألا يقل عن 32 حرفاً وألا يكون قيمة افتراضية');
  return secret;
}
function validateEnvironment() {
  const problems = [];
  if (isWeakSecret(process.env.JWT_SECRET)) problems.push('JWT_SECRET (missing/weak: need >= 32 random characters) -> admin routes are DISABLED until fixed');
  if (process.env.POS_API_KEY && isWeakSecret(process.env.POS_API_KEY)) problems.push('POS_API_KEY (weak: need >= 32 random characters)');
  if (!String(process.env.CRON_SECRET || '').trim()) problems.push('CRON_SECRET (not set: /api/cron/backup is disabled)');
  else if (isWeakSecret(process.env.CRON_SECRET, 24)) problems.push('CRON_SECRET (weak: need >= 24 random characters)');
  if (!process.env.MONGODB_URI) problems.push('MONGODB_URI (not set)');
  problems.forEach(p => console.warn(`⚠️ ENV CHECK: ${p}`));
  return problems;
}
validateEnvironment();

const ADMIN_TOKEN_TTL_SECONDS = 8 * 60 * 60;      // M8: 8 hours
const ADMIN_IDLE_TIMEOUT_MS = 60 * 60 * 1000;     // M8: 60 minutes idle
function issueAdminToken(user, jti = '') {
  return jwt.sign(
    { sub: user._id.toString(), username: user.username, ...(jti ? { jti } : {}) },
    getJwtSecret(),
    { expiresIn: ADMIN_TOKEN_TTL_SECONDS }
  );
}

// H3: Vercel's own header first, then the LAST hop of x-forwarded-for (the one appended by the nearest trusted proxy,
// the first hops are client-controlled), then the socket address.
function getClientIp(req) {
  const vercel = req.headers['x-vercel-forwarded-for'];
  if (typeof vercel === 'string' && vercel.trim()) return vercel.split(',')[0].trim().slice(0, 120);
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const hops = xff.split(',').map(x => x.trim()).filter(Boolean);
    if (hops.length) return hops[hops.length - 1].slice(0, 120);
  }
  return String(req.socket?.remoteAddress || 'unknown').slice(0, 120);
}
function describeAdminDevice(req) {
  const ua = String(req.headers['user-agent'] || '').slice(0, 500);
  let device = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android' : /windows/i.test(ua) ? 'Windows' : /macintosh|mac os/i.test(ua) ? 'Mac' : /linux/i.test(ua) ? 'Linux' : 'جهاز غير معروف';
  let browser = /edg\//i.test(ua) ? 'Edge' : /chrome\//i.test(ua) ? 'Chrome' : /firefox\//i.test(ua) ? 'Firefox' : /safari\//i.test(ua) ? 'Safari' : 'Browser';
  return `${browser} / ${device}`;
}
async function createAdminSession(user, req) {
  const jti = crypto.randomBytes(24).toString('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ADMIN_TOKEN_TTL_SECONDS * 1000);
  try {   // P5: alert the owner when a known account signs in from an IP + browser combination it never used before
    const ip = getClientIp(req), ua = String(req.headers['user-agent'] || '').slice(0, 500);
    const hadSessions = await AdminSession.exists({ userId: user._id });
    const knownDevice = hadSessions && await AdminSession.exists({ userId: user._id, ip, userAgent: ua });
    if (hadSessions && !knownDevice) sendSecurityAlert('دخول من جهاز أو IP جديد', `المستخدم ${user.username} من ${describeAdminDevice(req)} - ${ip}`);
  } catch (_) {}
  await AdminSession.create({ jti, userId: user._id, ip: getClientIp(req), userAgent: String(req.headers['user-agent'] || '').slice(0, 500), deviceLabel: describeAdminDevice(req), createdAt: now, lastSeenAt: now, expiresAt });
  return { jti, token: issueAdminToken(user, jti), expiresAt };
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buffer) {
  let bits = ''; for (const b of buffer) bits += b.toString(2).padStart(8, '0');
  let out = ''; for (let i = 0; i < bits.length; i += 5) { const chunk = bits.slice(i, i + 5).padEnd(5, '0'); out += BASE32_ALPHABET[parseInt(chunk, 2)]; }
  return out;
}
function base32Decode(value) {
  const clean = String(value || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = ''; for (const ch of clean) { const idx = BASE32_ALPHABET.indexOf(ch); if (idx >= 0) bits += idx.toString(2).padStart(5, '0'); }
  const bytes = []; for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
function generateTotpSecret() { return base32Encode(crypto.randomBytes(20)); }
function generateTotpCode(secret, timestamp = Date.now()) {
  const key = base32Decode(secret); const counter = Math.floor(timestamp / 30000); const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest(); const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24 | hmac[offset + 1] << 16 | hmac[offset + 2] << 8 | hmac[offset + 3]) % 1000000;
  return String(code).padStart(6, '0');
}
function verifyTotp(secret, code) {
  const wanted = String(code || '').replace(/\D/g, '').slice(0, 6); if (wanted.length !== 6 || !secret) return false;
  const now = Date.now(); for (const drift of [-1, 0, 1]) { const generated = generateTotpCode(secret, now + drift * 30000); if (crypto.timingSafeEqual(Buffer.from(generated), Buffer.from(wanted))) return true; }
  return false;
}

// R3: 2FA is mandatory for owners, user managers and backup managers. Until they enable it, their session only works for
// the 2FA setup/enable endpoints, /me, session list and logout. Emergency switch: ADMIN_2FA_ENFORCE=off.
const MFA_REQUIRED_PERMISSIONS = ['all', 'manage_users', 'manage_backup'];
const MFA_SETUP_ALLOWED_PATHS = new Set(['/api/admin/me', '/api/admin/logout', '/api/admin/security/2fa/setup', '/api/admin/security/2fa/enable', '/api/admin/security/sessions']);
function mfaSetupRequired(user) {
  if (String(process.env.ADMIN_2FA_ENFORCE || '').toLowerCase() === 'off') return false;
  return !user.totpEnabled && permsOf(user).some(p => MFA_REQUIRED_PERMISSIONS.includes(p));
}

// Shared by requireAdminAuth and optionalAdminAuth (C1 + H1).
// Accepts ONLY full session tokens: no `purpose` claim, a `jti` that maps to a live AdminSession.
async function authenticateAdminToken(req) {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return { error: 'missing' };
  const token = authHeader.slice(7).trim();
  let payload;
  try { payload = jwt.verify(token, getJwtSecret()); } catch (_) { return { error: 'invalid' }; }
  if (!payload || payload.purpose || !payload.jti || typeof payload.jti !== 'string' || !payload.sub) return { error: 'invalid' };
  const user = await AdminUser.findById(payload.sub).select('-password -totpSecret -totpPendingSecret');
  if (!user) return { error: 'invalid' };
  const session = await AdminSession.findOne({ jti: payload.jti, userId: user._id });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) return { error: 'revoked' };
  const lastSeen = session.lastSeenAt ? new Date(session.lastSeenAt).getTime() : 0;
  if (!lastSeen || Date.now() - lastSeen > ADMIN_IDLE_TIMEOUT_MS) return { error: 'idle' };
  if (Date.now() - lastSeen > 5 * 60 * 1000) await AdminSession.updateOne({ _id: session._id }, { $set: { lastSeenAt: new Date() } }).catch(() => null);
  return { user, session, payload };
}

async function requireAdminAuth(req, res, next) {
  try {
    const auth = await authenticateAdminToken(req);
    if (auth.error === 'missing') return res.status(401).json({ message: 'يرجى تسجيل الدخول أولاً' });
    if (auth.error) return res.status(401).json({ message: auth.error === 'invalid' ? 'انتهت أو لم تعد جلسة الإدارة صالحة' : 'تم إنهاء جلسة الإدارة' });
    req.adminSession = auth.session;
    req.adminUser = auth.user;
    req.adminJwt = auth.payload;
    if (mfaSetupRequired(auth.user) && !MFA_SETUP_ALLOWED_PATHS.has(String(req.originalUrl || '').split('?')[0])) {
      return res.status(403).json({ message: 'يجب تفعيل التحقق بخطوتين (2FA) أولاً من صفحة النظام قبل استخدام لوحة الإدارة', code: 'MFA_SETUP_REQUIRED' });
    }
    next();
  } catch (err) {
    return res.status(401).json({ message: 'انتهت أو لم تعد جلسة الإدارة صالحة' });
  }
}

async function optionalAdminAuth(req, _res, next) {
  try {
    const auth = await authenticateAdminToken(req);
    req.adminUser = auth.error ? null : auth.user;
    if (!auth.error) { req.adminSession = auth.session; req.adminJwt = auth.payload; }
  } catch (_) {
    req.adminUser = null;
  }
  next();
}

// M8: permission denials are written to the activity log (who, what, from where).
function denyPermission(req, res) {
  logActivity('رفض صلاحية', `${req.method} ${String(req.originalUrl || req.path).split('?')[0].slice(0, 120)} — IP ${getClientIp(req)}`, req.adminUser?.username || 'غير معروف');
  return res.status(403).json({ message: 'ليس لديك صلاحية لتنفيذ هذا الإجراء' });
}

function requirePermission(permission) {
  return (req, res, next) => {
    const permissions = Array.isArray(req.adminUser?.permissions) ? req.adminUser.permissions : [];
    if (permissions.includes('all') || permissions.includes(permission)) return next();
    return denyPermission(req, res);
  };
}

function requireAnyPermission(...wanted) {
  return (req, res, next) => {
    const permissions = Array.isArray(req.adminUser?.permissions) ? req.adminUser.permissions : [];
    if (permissions.includes('all') || wanted.some(p => permissions.includes(p))) return next();
    return denyPermission(req, res);
  };
}

function requireSelfOrPermission(permission) {
  return (req, res, next) => {
    const isSelf = req.adminUser && String(req.adminUser._id) === String(req.params.id);
    const permissions = Array.isArray(req.adminUser?.permissions) ? req.adminUser.permissions : [];
    if (isSelf || permissions.includes('all') || permissions.includes(permission)) return next();
    return denyPermission(req, res);
  };
}

const VALID_ADMIN_PERMISSIONS = new Set([
  'all', 'add_product', 'edit_product', 'delete_product',
  'manage_categories', 'manage_settings', 'manage_backup', 'view_reports', 'manage_users',
  'manage_orders', 'manage_media', 'manage_marketing', 'manage_returns', 'manage_security',
  'manage_system', 'view_visitor_details'
]);

function normalizePermissions(value) {
  if (!Array.isArray(value)) return [];
  const cleaned = [...new Set(value.map(v => String(v).trim()).filter(v => VALID_ADMIN_PERMISSIONS.has(v)))];
  return cleaned.includes('all') ? ['all'] : cleaned;
}

const ADMIN_ROLE_LABELS = { owner: 'المالك', manager: 'مدير', orders: 'الطلبات', warehouse: 'المخزون', marketing: 'التسويق', support: 'خدمة العملاء', custom: 'مخصص' };
function normalizeRoleKey(value) { const key = String(value || 'custom').toLowerCase(); return Object.prototype.hasOwnProperty.call(ADMIN_ROLE_LABELS, key) ? key : 'custom'; }

// C2 helpers
const MIN_ADMIN_PASSWORD_LENGTH = 10;
const permsOf = u => (Array.isArray(u?.permissions) ? u.permissions : []);
const hasAllPermission = u => permsOf(u).includes('all');
function isValidAdminUsername(value) {
  const v = String(value || '').trim();
  return v.length >= 2 && v.length <= 64 && !/[\u0000-\u001f<>"'`\\]/.test(v);
}
async function revokeAdminSessions(userId, exceptJti = '') {
  const filter = { userId, revokedAt: null };
  if (exceptJti) filter.jti = { $ne: exceptJti };
  await AdminSession.updateMany(filter, { $set: { revokedAt: new Date() } });
}
// Only a full admin may hand out permissions it does not hold itself ('all' included).
function cannotGrant(actor, wantedPermissions) {
  if (hasAllPermission(actor)) return false;
  const mine = new Set(permsOf(actor));
  return wantedPermissions.some(p => p === 'all' || !mine.has(p));
}

// R2: hash any password that is still stored in the old plain-text format. Runs once per cold start, right after connecting.
async function migrateLegacyPasswords() {
  try {
    const legacy = await AdminUser.find({ password: { $not: /^scrypt\$/ } }).select('+password');
    for (const u of legacy) {
      if (!u.password) continue;
      u.password = hashPassword(u.password);
      await u.save();
      console.log('🔐 migrated a legacy password hash for an admin account');
    }
  } catch (err) { console.error('Legacy password migration error:', err); }
}
// ---- v2.9.16 hotfix: the Christmas offer plate belongs back as the MAIN image ----
// An earlier build shipped a one-off repair that ran against the live database and swapped each
// product's main image to the plain photo, parking the offer plate at the end of the gallery.
// The owner wants the offer plates as the main images, so this
// puts the plate back on top and keeps the plain photo as the second image so nothing is lost.
// The grid, the cart, the share card and the OG image all read `image`, so this is what makes the
// offer show on the card again.
// Idempotent: a product is only touched while its main image is still the plain photo and the
// plate is still in its gallery, so a second cold start matches nothing and writes nothing.
const OFFER_PLATE_MAIN_IMAGE_RESTORES = [
  { productId: '6a36cfd4d0d4d0e7b40115fa', plateId: 'technology_store/yanqd9vlve8bmunze9aj', photoId: 'technology_store/vkrykomeqqdhrtl5gcb2' },
  { productId: '6b1ee2283ebac35b0e9a6051', plateId: 'technology_store/jc9fnjawuvhzhqlifqnu', photoId: 'technology_store/f8ljiqhbnyj1p48fajca' },
  { productId: '6aff5377d9490589f0a6bf34', plateId: 'technology_store/zixiildbradkjdqajlws', photoId: 'technology_store/reom6kgbx4ra6au1axh5' },
  { productId: '6a733b3946f39d931e05afd3', plateId: 'technology_store/eauvpiu1fyzxnseinr3w', photoId: 'technology_store/bm2rgsoyehgwpcnrf3ra' },
  { productId: '6a36cfd4d0d4d0e7b40115b2', plateId: 'technology_store/du9jdtqy1vnmvuc6motv', photoId: 'technology_store/o1vbzzmesqwglplzpzfp' },
  { productId: '6a36cfd4d0d4d0e7b401159d', plateId: 'technology_store/pouactmusdlbgqkw6qcl', photoId: 'technology_store/hxzv1msgbq0cyakleeny' },
  { productId: '6a36cfd4d0d4d0e7b4011580', plateId: 'technology_store/vtxlfxyjepeed5wa75e2', photoId: 'technology_store/nejnnzqw60uhcydbes6a' }
];
let offerPlateMainImageRestoreStarted = false;
async function restoreOfferPlatesAsMainImages() {
  if (offerPlateMainImageRestoreStarted) return;
  offerPlateMainImageRestoreStarted = true;
  try {
    const ids = OFFER_PLATE_MAIN_IMAGE_RESTORES.map(fix => fix.productId);
    // One indexed read. After the first successful run the filter below matches nothing,
    // so a cold start costs a single $in lookup and writes nothing.
    const products = await Product.find({ _id: { $in: ids } }).select('title image imagePublicId additionalImages').lean();
    const ops = [];
    for (const product of products) {
      const fix = OFFER_PLATE_MAIN_IMAGE_RESTORES.find(f => f.productId === String(product._id));
      // Still in the state we expect? Main image is the plain photo...
      if (!fix || !product.image || !String(product.image).includes(fix.photoId)) continue;
      const gallery = Array.isArray(product.additionalImages) ? product.additionalImages : [];
      // ...and the plate is still sitting in the gallery.
      const plate = gallery.find(a => a && String(a.url || '').includes(fix.plateId));
      if (!plate || !plate.url) {
        console.warn(`[offer-plate] no offer plate found in the gallery for ${fix.productId}; left untouched`);
        continue;
      }
      // Every other gallery image keeps its current order; the plain photo takes the first slot.
      const rest = gallery.filter(a => a !== plate);
      const nextGallery = [{ url: product.image, publicId: product.imagePublicId || fix.photoId }, ...rest];
      ops.push({
        updateOne: {
          // The filter repeats both "still the photo" and "plate still in the gallery" checks, so
          // two instances starting at once cannot both write, and a product is never touched twice.
          filter: { _id: product._id, image: product.image, 'additionalImages.url': plate.url },
          update: { $set: { image: plate.url, imagePublicId: plate.publicId || fix.plateId, additionalImages: nextGallery } }
        }
      });
    }
    if (!ops.length) return;
    const result = await Product.bulkWrite(ops);
    console.log(`[offer-plate] put the offer plate back as the main image on ${result.modifiedCount} product(s)`);
  } catch (err) { console.error('Offer plate main image restore error:', err); }
}
async function initDefaultAdmin() {
  await migrateLegacyPasswords();
  // Not awaited: it runs alongside the first request instead of delaying it, and a cold start
  // that is frozen before it finishes simply retries on the next one (the write is idempotent).
  restoreOfferPlatesAsMainImages();
  try {
    const count = await AdminUser.countDocuments();
    if (count === 0) {
      const username = String(process.env.ADMIN_USERNAME || '').trim();
      const password = String(process.env.ADMIN_PASSWORD || '');
      if (!username || !password) {
        console.warn('⚠️ لم يتم إنشاء مدير افتراضي: اضبط ADMIN_USERNAME و ADMIN_PASSWORD في متغيرات البيئة.');
        return;
      }
      if (password.length < 12) {   // R2
        console.warn('⚠️ لم يتم إنشاء مدير افتراضي: ADMIN_PASSWORD يجب ألا يقل عن 12 حرفاً.');
        return;
      }
      const admin = new AdminUser({
        username,
        password: hashPassword(password),
        role: 'المالك',
        roleKey: 'owner',
        permissions: ['all']
      });
      await admin.save();
      console.log('✅ تم إنشاء حساب المدير الافتراضي من متغيرات البيئة');
    }
  } catch (err) {
    console.error('Error initializing default admin:', err);
  }
}

// تعريف موديل القسم (Category Schema)
const categorySchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true },
  createdAt: { type: Date, default: Date.now }
});
const Category = mongoose.model('Category', categorySchema);

// تعريف موديل المنتج (Product Schema)
const productSchema = new mongoose.Schema({
  title: { type: String, required: true },
  category: { type: String, required: true },
  price: { type: Number, required: true },
  oldPrice: { type: Number },
  // Site-owned offer. The POS sync never reads or writes offerPrice or discountExpiresAt:
  // `price` stays the regular price the POS owns, and an offer only changes what the customer
  // pays while it is running. discountExpiresAt is the offer's end date.
  offerPrice: { type: Number, default: null },
  description: [String],
  image: { type: String, required: true },
  imagePublicId: String,
  additionalImages: [{
    url: String,
    publicId: String
  }],
  stockQuantity: { type: Number, default: 1 },
  costPrice: { type: Number, default: 0 },
  sku: { type: String, default: '', index: true },
  posItemId: { type: Number, index: true, sparse: true },
  source: { type: String, default: 'website', index: true },
  lastSyncedAt: { type: Date },
  warranty: { type: String, default: '' },
  // Legacy/internal field. Existing data may contain supplier names, so never expose it publicly.
  brand: { type: String, default: '' },
  // Customer-facing brand. Kept separate so old supplier data is preserved but private.
  publicBrand: { type: String, default: '' },
  discountExpiresAt: { type: Date },
  // Store-growth / merchandising fields. All optional for backward compatibility.
  isFeatured: { type: Boolean, default: false, index: true },
  merchPriority: { type: Number, default: 0, min: 0, max: 100 },
  merchTier: { type: String, enum: ['hero', 'normal', 'accessory'], default: 'normal' },
  customBadge: { type: String, default: '' },
  tags: { type: [String], default: [] },
  seoTitle: { type: String, default: '' },
  seoDescription: { type: String, default: '' },
  variants: [{
    label: { type: String, default: 'الخيار' }, value: { type: String, default: '' },
    price: Number, oldPrice: Number, stockQuantity: { type: Number, default: 0 }, sku: { type: String, default: '' }, image: { type: String, default: '' }
  }],
  isHidden: { type: Boolean, default: false, index: true },
  visibilityManuallySet: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now, index: true }
});

// ---- Offers, owned by the site ------------------------------------------------------------------
// An offer is live when offerPrice is set, below `price`, and discountExpiresAt is in the future.
// If the POS lowers `price` to offerPrice or below, the offer stops being live by itself: the
// product simply sells at `price`, which is never more than what the customer was promised.
function offerEndsAt(product) {
  const raw = product && product.discountExpiresAt;
  if (!raw) return 0;
  const t = new Date(raw).getTime();
  return Number.isFinite(t) ? t : 0;
}
function isOfferLive(product, now = Date.now()) {
  const offer = Number(product && product.offerPrice);
  const price = Number(product && product.price);
  if (!(offer > 0) || !(price > 0) || !(offer < price)) return false;
  const ends = offerEndsAt(product);
  return !ends || ends > now;
}
function effectivePrice(product, now = Date.now()) {
  if (isOfferLive(product, now)) return Math.round(Number(product.offerPrice) * 100) / 100;
  const price = Number(product && product.price);
  return Number.isFinite(price) && price > 0 ? Math.round(price * 100) / 100 : 0;
}
function offerStatus(product, now = Date.now()) {
  const offer = Number(product && product.offerPrice);
  if (!(offer > 0)) return 'none';
  const price = Number(product && product.price);
  if (!(offer < price)) return 'suspended';
  const ends = offerEndsAt(product);
  if (ends && ends <= now) return 'expired';
  if (!ends) return 'no_end';
  return 'live';
}

const Product = mongoose.model('Product', productSchema);

// تعريف موديل إعدادات المتجر (Settings Schema)
const settingsSchema = new mongoose.Schema({
  defaultProductImage: { type: String, default: '' },
  lightHeroImage: { type: String, default: 'main-banner.webp' },
  darkHeroImage: { type: String, default: 'main-banner.webp' },
  storeLogo: { type: String, default: '' },
  isShippingEnabled: { type: Boolean, default: false },
  pickupEnabled: { type: Boolean, default: true },
  freeShippingThreshold: { type: Number, default: 0 },
  shippingZones: [{ name: String, governorate: String, fee: { type: Number, default: 0 }, eta: { type: String, default: '' }, enabled: { type: Boolean, default: true } }],
  shippingInstructions: { type: String, default: '' },
  paymentCashOnDelivery: { type: Boolean, default: true },
  paymentInstapay: { type: Boolean, default: false },
  instapayHandle: { type: String, default: '' },
  paymentStorePickup: { type: Boolean, default: true },
  posApiKey: { type: String, default: () => String(process.env.POS_API_KEY || '').trim() },
  isCrossSellEnabled: { type: Boolean, default: false },
  isQuickBuyEnabled: { type: Boolean, default: false },
  isPixelEnabled: { type: Boolean, default: false },
  fbPixelId: { type: String, default: '' },
  whatsappNumber: { type: String, default: '201515664919' },
  whatsappChannelUrl: { type: String, default: 'https://whatsapp.com/channel/0029VbCqfLn9cDDaxSaaXg3W' },
  facebookUrl: { type: String, default: 'https://www.facebook.com/technologystore.official/' },
  instagramUrl: { type: String, default: 'https://www.instagram.com/technologystore.official/' },
  telegramUrl: { type: String, default: 'https://t.me/TehnologyStore' },
  tiktokUrl: { type: String, default: 'https://www.tiktok.com/@technologystore.official' },
  xUrl: { type: String, default: 'https://x.com/techstoreeg' },
  // Storefront experience switches. Defaults preserve the current storefront behavior.
  enableWishlist: { type: Boolean, default: true },
  enableCompare: { type: Boolean, default: true },
  enableRecentlyViewed: { type: Boolean, default: true },
  enableSmartSearch: { type: Boolean, default: true },
  showHomeCollections: { type: Boolean, default: true },
  lowStockThreshold: { type: Number, default: 3 },
  newProductDays: { type: Number, default: 30 },
  offersCategoryLabel: { type: String, default: '🔥 عروض وخصومات', maxlength: 80 },
  // Top promotional banner managed from admin.
  promoBannerEnabled: { type: Boolean, default: false },
  promoBannerText: { type: String, default: '' },
  promoBannerButtonText: { type: String, default: 'اكتشف الآن' },
  promoBannerLink: { type: String, default: '/products' },
  promoBannerImage: { type: String, default: '' },
  promoBannerImagePublicId: { type: String, default: '' },
  promoBannerStartsAt: { type: Date },
  promoBannerEndsAt: { type: Date },
  // Lightweight seasonal effects. Off by default and date-aware.
  seasonalEffectEnabled: { type: Boolean, default: false },
  seasonalEffect: { type: String, enum: ['off','snow','hearts','spring','autumn','ramadan','eid','confetti'], default: 'off' },
  seasonalEffectIntensity: { type: String, enum: ['low','medium','high'], default: 'medium' },
  seasonalMessage: { type: String, default: '' },
  seasonalEffectStartsAt: { type: Date },
  seasonalEffectEndsAt: { type: Date },
  // v2.9.5: list of occasions (banner + effect each, with its own dates). Once saved, it replaces the legacy flat fields above.
  occasions: { type: [mongoose.Schema.Types.Mixed], default: [] },
  occasionsManaged: { type: Boolean, default: false },
  // Optional Web Push feature. It is harmless when VAPID env vars are absent.
  pushEnabled: { type: Boolean, default: false },
  pushLastTitle: { type: String, default: '' },
  pushLastBody: { type: String, default: '' },
  pushLastUrl: { type: String, default: '/products' },
  pushLastSentAt: { type: Date },
  createdAt: { type: Date, default: Date.now }
});
const Settings = mongoose.model('Settings', settingsSchema);

// تعريف موديل الإحصائيات (Analytics Schema)
const analyticsSchema = new mongoose.Schema({
  key: { type: String, default: 'main' },
  views: { type: Object, default: {} },
  cart_adds: { type: Object, default: {} },
  whatsapp_orders: { type: Object, default: {} },
  page_visits: { type: Object, default: {} },
  total_visits: { type: Number, default: 0 },
  daily_visits: { type: Object, default: {} }
});
const Analytics = mongoose.model('Analytics', analyticsSchema);

// Monthly analytics snapshots keep historical reports separated by month without deleting raw tracking data.
const analyticsMonthlyArchiveSchema = new mongoose.Schema({
  month: { type: String, required: true, unique: true, index: true }, // YYYY-MM
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },
  summary: { type: Object, default: {} },
  funnel: { type: Object, default: {} },
  sources: { type: [mongoose.Schema.Types.Mixed], default: [] },
  topProducts: { type: [mongoose.Schema.Types.Mixed], default: [] },
  topPages: { type: [mongoose.Schema.Types.Mixed], default: [] },
  generatedAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
}, { minimize: false });
const AnalyticsMonthlyArchive = mongoose.model('AnalyticsMonthlyArchive', analyticsMonthlyArchiveSchema);

// تعريف موديل تتبع الزوار (Visitor Schema) — V8 source attribution & sessions
const visitorSchema = new mongoose.Schema({
  visitorId: { type: String, required: true, unique: true }, ip: { type: String, default: '' }, location: { type: String, default: '' }, country: String, city: String,
  device: String, deviceType: String, browser: String, os: String, language: String, screen: String, timezone: String,
  referrer: String, utmSource: String, utmMedium: String, utmCampaign: String, utmContent: String, utmTerm: String, shareSource: String,
  source: { type: String, default: 'Direct', index: true }, medium: { type: String, default: 'direct' },
  firstSource: { type: String, default: 'Direct' }, firstReferrer: String, firstLandingPage: String, lastLandingPage: String, lastPage: String,
  knownCustomerName: { type: String, default: '' }, knownCustomerPhone: { type: String, default: '' }, lastOrderNumber: { type: String, default: '' }, ordersCount: { type: Number, default: 0 },
  visitCount: { type: Number, default: 0 }, sessionCount: { type: Number, default: 0 }, firstSeenAt: { type: Date, default: Date.now }, lastSeenAt: { type: Date, default: Date.now }, timestamp: { type: Date, default: Date.now }
}, { minimize: false });
const Visitor = mongoose.model('Visitor', visitorSchema);

const visitorSessionSchema = new mongoose.Schema({
  sessionId: { type: String, required: true, unique: true, index: true }, visitorId: { type: String, required: true, index: true },
  ip: String, location: String, country: String, city: String, source: { type: String, default: 'Direct', index: true }, medium: String, referrer: String,
  utmSource: String, utmMedium: String, utmCampaign: String, utmContent: String, utmTerm: String, shareSource: String,
  entryPage: String, exitPage: String, device: String, deviceType: String, browser: String, os: String, language: String, screen: String, timezone: String,
  pageCount: { type: Number, default: 1 }, activeSeconds: { type: Number, default: 0 }, startedAt: { type: Date, default: Date.now }, lastSeenAt: { type: Date, default: Date.now }
});
const VisitorSession = mongoose.model('VisitorSession', visitorSessionSchema);

const reviewSchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
  name: { type: String, required: true },
  rating: { type: Number, min: 1, max: 5, required: true },
  // Legacy field kept for backwards compatibility. New moderation keeps both the original
  // customer wording and the polished wording that is actually published.
  comment: { type: String, default: '' },
  originalComment: { type: String, default: '' },
  publishedComment: { type: String, default: '' },
  storeReply: { type: String, default: '' },
  verifiedPurchase: { type: Boolean, default: false, index: true },
  verifiedOrderNumber: { type: String, default: '' },
  status: { type: String, enum: ['pending','published','rejected','hidden'], default: 'pending', index: true },
  approved: { type: Boolean, default: false, index: true },
  moderatedBy: { type: String, default: '' },
  moderatedAt: Date,
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});
const Review = mongoose.model('Review', reviewSchema);

const couponSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true }, type: { type: String, enum: ['percent','fixed'], default: 'percent' },
  value: { type: Number, required: true, min: 0 }, minSubtotal: { type: Number, default: 0 }, maxDiscount: { type: Number, default: 0 }, startsAt: Date, endsAt: Date,
  usageLimit: { type: Number, default: 0 }, usedCount: { type: Number, default: 0 }, enabled: { type: Boolean, default: true }, createdAt: { type: Date, default: Date.now }
});
const Coupon = mongoose.model('Coupon', couponSchema);

const stockNotifySchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true }, productTitle: String, name: String, phone: { type: String, required: true },
  status: { type: String, enum: ['waiting','notified','cancelled'], default: 'waiting', index: true }, createdAt: { type: Date, default: Date.now }, notifiedAt: Date
});
stockNotifySchema.index({ productId: 1, phone: 1, status: 1 });
const StockNotify = mongoose.model('StockNotify', stockNotifySchema);

// Web Push subscriptions are optional and isolated from product/order data.
const pushSubscriptionSchema = new mongoose.Schema({
  endpoint: { type: String, required: true, unique: true },
  keys: {
    p256dh: { type: String, required: true },
    auth: { type: String, required: true }
  },
  userAgent: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now }
});
const PushSubscription = mongoose.model('PushSubscription', pushSubscriptionSchema);

// تعريف موديل سجل النشاطات (Activity Log Schema)
const activityLogSchema = new mongoose.Schema({
  action: { type: String, required: true },
  details: { type: String, default: '' },
  user: { type: String, default: 'نظام' },
  timestamp: { type: Date, default: Date.now }
});
const ActivityLog = mongoose.model('ActivityLog', activityLogSchema);


// V9 — conversion funnel, abandoned carts, returns, backup history
const visitorEventSchema = new mongoose.Schema({
  visitorId: { type: String, default: '', index: true },
  sessionId: { type: String, default: '', index: true },
  type: { type: String, required: true, index: true },
  source: { type: String, default: 'Direct', index: true },
  medium: { type: String, default: '' },
  campaign: { type: String, default: '', index: true },
  path: { type: String, default: '' },
  productId: { type: String, default: '' },
  productTitle: { type: String, default: '' },
  orderNumber: { type: String, default: '' },
  value: { type: Number, default: 0 },
  metadata: { type: Object, default: {} },
  createdAt: { type: Date, default: Date.now, index: true }
}, { minimize: true });
visitorEventSchema.index({ sessionId: 1, type: 1, createdAt: -1 });
const VisitorEvent = mongoose.model('VisitorEvent', visitorEventSchema);

const abandonedCartSchema = new mongoose.Schema({
  visitorId: { type: String, required: true, index: true },
  sessionId: { type: String, required: true, index: true },
  source: { type: String, default: 'Direct', index: true },
  campaign: { type: String, default: '', index: true },
  customerName: { type: String, default: '' },
  phone: { type: String, default: '' },
  stage: { type: String, enum: ['cart','checkout','contact'], default: 'cart', index: true },
  items: [{ productId: String, title: String, variant: String, quantity: Number, price: Number }],
  subtotal: { type: Number, default: 0 },
  status: { type: String, enum: ['active','recovered','expired'], default: 'active', index: true },
  recoveredOrderNumber: { type: String, default: '' },
  firstSeenAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now, index: true }
}, { minimize: true });
abandonedCartSchema.index({ visitorId: 1, sessionId: 1 }, { unique: true });
const AbandonedCart = mongoose.model('AbandonedCart', abandonedCartSchema);

const returnRequestSchema = new mongoose.Schema({
  returnNumber: { type: String, required: true, unique: true, index: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
  orderNumber: { type: String, required: true, index: true },
  customerName: { type: String, default: '' },
  customerPhone: { type: String, required: true },
  type: { type: String, enum: ['return','exchange'], default: 'return' },
  reason: { type: String, required: true },
  details: { type: String, default: '' },
  items: [{ title: String, variant: String, quantity: Number }],
  status: { type: String, enum: ['pending','approved','rejected','received','refunded','replaced','closed'], default: 'pending', index: true },
  adminNote: { type: String, default: '' },
  history: [{ status: String, at: { type: Date, default: Date.now }, note: String, user: String }],
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now }
});
const ReturnRequest = mongoose.model('ReturnRequest', returnRequestSchema);

const backupRecordSchema = new mongoose.Schema({
  publicId: { type: String, default: '' },
  url: { type: String, default: '' },
  bytes: { type: Number, default: 0 },
  status: { type: String, enum: ['success','failed'], default: 'success' },
  trigger: { type: String, default: 'manual' },
  triggeredBy: { type: String, default: 'system' },
  error: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now, index: true }
});
const BackupRecord = mongoose.model('BackupRecord', backupRecordSchema);

// تعريف موديل الطلبات (Order Schema)
const orderSchema = new mongoose.Schema({
  orderNumber: { type: String, required: true, unique: true },
  customerName: { type: String, required: true },
  customerPhone: { type: String, required: true },
  customerAddress: { type: String, required: true },
  notes: { type: String, default: '' },
  visitorId: { type: String, default: '', index: true }, sessionId: { type: String, default: '' },
  checkoutToken: { type: String, index: true, sparse: true, unique: true },
  deliveryMethod: { type: String, enum: ['shipping','pickup'], default: 'pickup' }, governorate: { type: String, default: '' }, area: { type: String, default: '' },
  shippingAmount: { type: Number, default: 0 }, paymentMethod: { type: String, default: 'cash_on_delivery' }, couponCode: { type: String, default: '' }, discountAmount: { type: Number, default: 0 },
  items: [{
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    posItemId: { type: Number },
    sku: { type: String }, variant: { type: String, default: '' }, variantId: { type: String, default: '' }, variantValue: { type: String, default: '' },
    title: { type: String },
    quantity: { type: Number, default: 1 },
    price: { type: Number, required: true },
    lineTotal: { type: Number, required: true }
  }],
  subtotal: { type: Number, required: true },
  total: { type: Number, required: true },
  status: { type: String, enum: ['pending', 'received_by_pos', 'confirmed', 'processing', 'out_for_delivery', 'completed', 'cancelled'], default: 'pending' },
  statusHistory: [{ status: String, at: { type: Date, default: Date.now }, note: String }],
  posInvoiceId: { type: String, default: '', index: true },
  invoiceCreatedAt: Date,
  paymentStatus: { type: String, enum: ['pending','reserved','paid','cash_on_delivery','cancelled','refunded'], default: 'pending', index: true },
  paymentStatusUpdatedAt: Date,
  // Legacy fields kept only for backward compatibility. New website orders never reserve/decrement stock.
  stockReservationStatus: { type: String, enum: ['none','reserved','consumed','released'], default: 'none', index: true },
  stockReservedAt: Date, stockReservationFinalizedAt: Date,
  shippingCarrier: { type: String, default: '' }, trackingNumber: { type: String, default: '' }, trackingUrl: { type: String, default: '' }, estimatedDeliveryAt: Date,
  createdAt: { type: Date, default: Date.now }
});
orderSchema.index({createdAt:-1,posInvoiceId:1});
const Order = mongoose.model('Order', orderSchema);

// Service center requests are independent of sales/orders and NEVER touch POS stock.
const SERVICE_TYPES = Object.freeze(['computer', 'laptop', 'camera', 'network', 'installation', 'other']);
const SERVICE_STATUSES = Object.freeze(['new', 'contacted', 'inspecting', 'waiting_parts', 'repairing', 'ready', 'completed', 'cancelled']);
const maintenanceRequestSchema = new mongoose.Schema({
  ticketNumber: { type: String, unique: true, required: true, index: true },
  customerName: { type: String, required: true, maxlength: 80 },
  customerPhone: { type: String, required: true, maxlength: 20 },
  serviceType: { type: String, required: true, maxlength: 40 },
  serviceId: { type: String, default: '', maxlength: 40 },
  serviceTitle: { type: String, default: '', maxlength: 100 },
  priceAtRequest: { type: String, default: '', maxlength: 100 },
  device: { type: String, default: '', maxlength: 120 },
  problem: { type: String, required: true, maxlength: 1200 },
  area: { type: String, default: '', maxlength: 120 },
  preferredContact: { type: String, enum: ['whatsapp', 'phone'], default: 'whatsapp' },
  status: { type: String, enum: SERVICE_STATUSES, default: 'new', index: true },
  internalNote: { type: String, default: '', maxlength: 1200 },
  statusHistory: [{ status: String, at: { type: Date, default: Date.now } }]
}, { timestamps: true });
maintenanceRequestSchema.index({ createdAt: -1 });
const MaintenanceRequest = mongoose.model('MaintenanceRequest', maintenanceRequestSchema);

// The single service catalogue is editable independently of POS, orders and stock.
const DEFAULT_MAINTENANCE_CATALOG = Object.freeze({
  heroTitle: 'جهازك محتاج صيانة؟ إحنا معاك.',
  heroDescription: 'اختار الخدمة المناسبة وسجّل طلبك في خطوات بسيطة. هنراجع التفاصيل ونتواصل معاك لتأكيد التكلفة والموعد قبل أي إجراء.',
  sectionTitle: 'بنساعدك في إيه؟',
  sectionDescription: 'اختار القسم ثم الخدمة اللي محتاجها، ولو مش متأكد اختار مشكلة أخرى.',
  primaryCta: 'اطلب صيانة الآن', secondaryCta: 'متابعة طلب سابق',
  requestTitle: 'سجّل طلب صيانة', requestDescription: 'املأ بياناتك الأساسية، وحدد الخدمة، واستلم رقم متابعة على الشاشة.',
  trackTitle: 'تابع حالة الصيانة', trackDescription: 'اكتب رقم المتابعة مع نفس رقم الهاتف اللي سجلت بيه.',
  footerTagline: 'خدمة صيانة ومتابعة بدون تعقيد.',
  highlights: ['طلب إلكتروني مباشر', 'رقم متابعة لكل طلب', 'لا يوجد دفع مقدم عبر الموقع'],
  processSteps: ['سجّل طلب الصيانة.', 'فريقنا يراجع التفاصيل ويتواصل معاك.', 'نتفق معاك على الخدمة والتكلفة.', 'تتابع الحالة برقم الطلب لحد الاستلام.'],
  showPrices: true, showHeroVisual: true,
  categories: [
    { id: 'computer', title: 'كمبيوتر وتجميعات', description: 'تشخيص وصيانة وترقية أجهزة الكمبيوتر', icon: '🖥️', enabled: true },
    { id: 'laptop', title: 'لابتوب', description: 'أعطال الجهاز والأداء والبرامج', icon: '💻', enabled: true },
    { id: 'camera', title: 'كاميرات مراقبة', description: 'التركيب والضبط والفحص', icon: '📷', enabled: true },
    { id: 'network', title: 'شبكات وراوترات', description: 'الشبكات والواي فاي', icon: '📶', enabled: true },
    { id: 'installation', title: 'تركيب وإعداد', description: 'إعداد الأجهزة والبرمجيات', icon: '⚙️', enabled: true },
    { id: 'other', title: 'مشكلة أخرى', description: 'مش عارف نوع العطل؟ احكيلنا', icon: '🔧', enabled: true }
  ],
  services: [
    { id: 'computer_check', categoryId: 'computer', title: 'كشف وتشخيص جهاز الكمبيوتر', description: 'تحديد سبب العطل قبل بدء الإصلاح', priceType: 'quote', price: null, enabled: true },
    { id: 'laptop_check', categoryId: 'laptop', title: 'فحص اللابتوب', description: 'تقييم مشكلة الأداء أو التشغيل', priceType: 'quote', price: null, enabled: true },
    { id: 'camera_setup', categoryId: 'camera', title: 'ضبط وتركيب كاميرات المراقبة', description: 'حسب عدد الكاميرات والمكان', priceType: 'quote', price: null, enabled: true },
    { id: 'network_check', categoryId: 'network', title: 'تشخيص أعطال الشبكة', description: 'فحص الاتصال وإعدادات الراوتر', priceType: 'quote', price: null, enabled: true },
    { id: 'software_install', categoryId: 'installation', title: 'تحميل وتثبيت البرامج', description: 'اختار البرامج المطلوبة واكتب التفاصيل عند الحاجة', priceType: 'quote', price: null, enabled: true },
    { id: 'windows_install', categoryId: 'installation', title: 'تثبيت ويندوز وتعريفات الجهاز', description: 'تهيئة النظام والتعريفات حسب الجهاز', priceType: 'quote', price: null, enabled: true },
    { id: 'other_issue', categoryId: 'other', title: 'استفسار أو مشكلة غير محددة', description: 'هنساعدك تحدد الخدمة المناسبة', priceType: 'quote', price: null, enabled: true }
  ]
});
const maintenanceCatalogSchema = new mongoose.Schema({
  key: { type: String, default: 'main', unique: true },
  heroTitle: String, heroDescription: String, sectionTitle: String, sectionDescription: String,
  primaryCta: String, secondaryCta: String, requestTitle: String, requestDescription: String,
  trackTitle: String, trackDescription: String, footerTagline: String,
  highlights: [String], processSteps: [String], showPrices: Boolean, showHeroVisual: Boolean,
  categories: [{ id: String, title: String, description: String, icon: String, enabled: Boolean }],
  services: [{ id: String, categoryId: String, title: String, description: String,
    priceType: { type: String, enum: ['quote','from','fixed'], default: 'quote' }, price: Number, enabled: Boolean }]
}, { timestamps: true });
const MaintenanceCatalog = mongoose.model('MaintenanceCatalog', maintenanceCatalogSchema);
const plainMaintId = x => /^[a-z][a-z0-9_-]{0,39}$/.test(String(x || ''));
function normalizeMaintenanceCatalog(input) {
  if (!input || !Array.isArray(input.categories) || !Array.isArray(input.services))
    throw Object.assign(new Error('قائمة الأقسام والخدمات مطلوبة'), { statusCode: 400 });
  if (input.categories.length < 1 || input.categories.length > 25 || input.services.length > 150)
    throw Object.assign(new Error('الحد الأقصى 25 قسمًا و150 خدمة، ويجب وجود قسم واحد على الأقل'), { statusCode: 400 });
  const categories = input.categories.map(c => ({
    id: String(c.id || '').trim(), title: sanitizePlainText(c.title, 80),
    description: sanitizePlainText(c.description, 160), icon: sanitizePlainText(c.icon, 8), enabled: c.enabled !== false
  }));
  const ids = new Set();
  for (const c of categories) {
    if (!plainMaintId(c.id) || !c.title || ids.has(c.id))
      throw Object.assign(new Error('راجع معرفات وأسماء الأقسام؛ لا يسمح بتكرارها'), { statusCode: 400 });
    ids.add(c.id);
  }
  const serviceIds = new Set();
  const services = input.services.map(s => {
    const type = ['quote','from','fixed'].includes(s.priceType) ? s.priceType : 'quote';
    const amount = type === 'quote' ? null : (s.price == null || String(s.price).trim() === '' ? NaN : Number(s.price));
    return { id: String(s.id || '').trim(), categoryId: String(s.categoryId || '').trim(),
      title: sanitizePlainText(s.title, 100), description: sanitizePlainText(s.description, 220),
      enabled: s.enabled !== false, priceType: type, price: amount };
  });
  for (const service of services) {
    if (!plainMaintId(service.id) || serviceIds.has(service.id) || !ids.has(service.categoryId) || !service.title ||
        (service.priceType !== 'quote' && (!Number.isFinite(service.price) || service.price < 0 || service.price > 1000000))) {
      throw Object.assign(new Error('راجع أسماء الخدمات وأقسامها والأسعار؛ السعر يجب أن يكون رقمًا صالحًا'), { statusCode: 400 });
    }
    serviceIds.add(service.id);
  }
  return { heroTitle: sanitizePlainText(input.heroTitle, 110) || DEFAULT_MAINTENANCE_CATALOG.heroTitle,
    heroDescription: sanitizePlainText(input.heroDescription, 440) || DEFAULT_MAINTENANCE_CATALOG.heroDescription,
    sectionTitle: sanitizePlainText(input.sectionTitle, 90) || DEFAULT_MAINTENANCE_CATALOG.sectionTitle,
    sectionDescription: sanitizePlainText(input.sectionDescription, 230) || DEFAULT_MAINTENANCE_CATALOG.sectionDescription,
    primaryCta: sanitizePlainText(input.primaryCta, 50) || DEFAULT_MAINTENANCE_CATALOG.primaryCta,
    secondaryCta: sanitizePlainText(input.secondaryCta, 50) || DEFAULT_MAINTENANCE_CATALOG.secondaryCta,
    requestTitle: sanitizePlainText(input.requestTitle, 80) || DEFAULT_MAINTENANCE_CATALOG.requestTitle,
    requestDescription: sanitizePlainText(input.requestDescription, 260) || DEFAULT_MAINTENANCE_CATALOG.requestDescription,
    trackTitle: sanitizePlainText(input.trackTitle, 80) || DEFAULT_MAINTENANCE_CATALOG.trackTitle,
    trackDescription: sanitizePlainText(input.trackDescription, 260) || DEFAULT_MAINTENANCE_CATALOG.trackDescription,
    footerTagline: sanitizePlainText(input.footerTagline, 100) || DEFAULT_MAINTENANCE_CATALOG.footerTagline,
    highlights: (Array.isArray(input.highlights) ? input.highlights : DEFAULT_MAINTENANCE_CATALOG.highlights).slice(0,3).map(x=>sanitizePlainText(x,80)).filter(Boolean),
    processSteps: (Array.isArray(input.processSteps) ? input.processSteps : DEFAULT_MAINTENANCE_CATALOG.processSteps).slice(0,4).map(x=>sanitizePlainText(x,150)).filter(Boolean),
    showPrices: input.showPrices !== false, showHeroVisual: input.showHeroVisual !== false,
    categories, services };
}
async function getMaintenanceCatalog() {
  const doc = await MaintenanceCatalog.findOne({ key: 'main' }).select('-__v').lean();
  return doc ? { heroTitle: doc.heroTitle, heroDescription: doc.heroDescription,
    sectionTitle: doc.sectionTitle, sectionDescription: doc.sectionDescription,
    primaryCta: doc.primaryCta, secondaryCta: doc.secondaryCta,
    requestTitle: doc.requestTitle, requestDescription: doc.requestDescription,
    trackTitle: doc.trackTitle, trackDescription: doc.trackDescription,
    footerTagline: doc.footerTagline, highlights: doc.highlights, processSteps: doc.processSteps,
    showPrices: doc.showPrices, showHeroVisual: doc.showHeroVisual,
    categories: doc.categories || [], services: doc.services || [] } : DEFAULT_MAINTENANCE_CATALOG;
}
function maintenancePriceLabel(service) {
  return service.priceType === 'quote' ? 'السعر بعد الفحص والتأكيد' :
    `${service.priceType === 'from' ? 'يبدأ من ' : ''}${Number(service.price || 0).toLocaleString('ar-EG')} ج.م (استرشادي)`;
}



// Website orders never reserve, decrement, restore, or otherwise mutate inventory.
// Product quantities are read-only on the website and are supplied by Technology POS sync.

// دالة مساعدة لتسجيل حدث
// P5/H4: owner alerts through ALERT_WEBHOOK_URL (Slack/Discord/Telegram-bridge style {text} JSON). Never blocks or throws.
function sendSecurityAlert(event, details = '') {
  try {
    const url = process.env.ALERT_WEBHOOK_URL;
    const text = `🔐 [${event}] ${String(details).slice(0, 500)}`;
    console.warn('SECURITY ALERT:', event);
    if (!url) return;
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined }).catch(() => {});
  } catch (_) {}
}
async function logActivity(action, details, user = 'نظام') {
  try {
    const log = new ActivityLog({ action, details, user });
    await log.save();
  } catch (err) {
    console.error('Error saving activity log:', err);
  }
}

async function getOrCreateAnalytics() {
  let doc = await Analytics.findOne({ key: 'main' });
  if (!doc) {
    doc = new Analytics({ key: 'main', views: {}, cart_adds: {}, whatsapp_orders: {}, page_visits: {}, total_visits: 0, daily_visits: {} });
    await doc.save();
  }
  return doc;
}

function analyticsMonthBounds(monthValue) {
  const month = String(monthValue || '').trim();
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  const [year, monthNumber] = month.split('-').map(Number);
  if (monthNumber < 1 || monthNumber > 12) return null;
  const start = new Date(Date.UTC(year, monthNumber - 1, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, monthNumber, 1, 0, 0, 0, 0));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  return { month, start, end };
}

function previousClosedAnalyticsMonth() {
  const now = new Date();
  const firstThisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const prev = new Date(Date.UTC(firstThisMonth.getUTCFullYear(), firstThisMonth.getUTCMonth() - 1, 1));
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function buildMonthlyAnalyticsArchive(monthValue) {
  const bounds = analyticsMonthBounds(monthValue);
  if (!bounds) throw new Error('صيغة الشهر غير صحيحة');
  const { month, start, end } = bounds;
  const currentMonth = `${new Date().getUTCFullYear()}-${String(new Date().getUTCMonth() + 1).padStart(2, '0')}`;
  if (month >= currentMonth) throw new Error('يمكن أرشفة الشهور المكتملة فقط');

  const sessionQ = { startedAt: { $gte: start, $lt: end } };
  const eventQ = { createdAt: { $gte: start, $lt: end } };
  const submittedOrderQ = { createdAt: { $gte: start, $lt: end }, status: { $ne: 'cancelled' } };
  const invoicedSaleQ = {
    invoiceCreatedAt: { $gte: start, $lt: end },
    posInvoiceId: { $exists: true, $nin: ['', null] },
    status: { $ne: 'cancelled' }
  };

  const [sessions, eventAgg, submittedOrders, invoicedSales, topPages, topProducts] = await Promise.all([
    VisitorSession.find(sessionQ).select('visitorId sessionId source utmCampaign startedAt').lean(),
    VisitorEvent.aggregate([
      { $match: eventQ },
      { $group: { _id: '$type', count: { $sum: 1 }, sessions: { $addToSet: '$sessionId' } } }
    ]),
    Order.find(submittedOrderQ).select('visitorId orderNumber total status createdAt').lean(),
    Order.find(invoicedSaleQ).select('visitorId orderNumber total status invoiceCreatedAt items').lean(),
    VisitorEvent.aggregate([
      { $match: { ...eventQ, type: 'page_view' } },
      { $group: { _id: '$path', views: { $sum: 1 } } },
      { $sort: { views: -1 } },
      { $limit: 15 }
    ]),
    Order.aggregate([
      { $match: invoicedSaleQ },
      { $unwind: '$items' },
      { $group: { _id: '$items.title', qty: { $sum: '$items.quantity' }, revenue: { $sum: '$items.lineTotal' } } },
      { $sort: { revenue: -1, qty: -1 } },
      { $limit: 15 }
    ])
  ]);

  const eventMap = {};
  for (const row of eventAgg) eventMap[row._id] = { count: row.count || 0, sessions: (row.sessions || []).filter(Boolean).length };
  const uniqueVisitors = new Set(sessions.map(x => x.visitorId).filter(Boolean)).size;
  const totalSessions = sessions.length;
  const revenue = invoicedSales.reduce((sum, order) => sum + Number(order.total || 0), 0);
  const aov = invoicedSales.length ? revenue / invoicedSales.length : 0;

  const visitsBySource = {};
  const firstSessionByVisitor = new Map();
  for (const session of sessions) {
    const source = session.source || 'Direct';
    visitsBySource[source] = (visitsBySource[source] || 0) + 1;
    if (session.visitorId && !firstSessionByVisitor.has(session.visitorId)) firstSessionByVisitor.set(session.visitorId, session);
  }
  const salesBySource = {};
  for (const order of invoicedSales) {
    const session = firstSessionByVisitor.get(order.visitorId);
    const source = session?.source || 'Direct';
    if (!salesBySource[source]) salesBySource[source] = { orders: 0, revenue: 0 };
    salesBySource[source].orders += 1;
    salesBySource[source].revenue += Number(order.total || 0);
  }
  const sources = [...new Set([...Object.keys(visitsBySource), ...Object.keys(salesBySource)])]
    .map(source => ({
      source,
      visits: visitsBySource[source] || 0,
      orders: salesBySource[source]?.orders || 0,
      revenue: Math.round((salesBySource[source]?.revenue || 0) * 100) / 100,
      conversion: (visitsBySource[source] || 0) ? Math.round(((salesBySource[source]?.orders || 0) / (visitsBySource[source] || 1)) * 10000) / 100 : 0
    }))
    .sort((a, b) => b.revenue - a.revenue || b.visits - a.visits);

  const summary = {
    uniqueVisitors,
    totalSessions,
    submittedOrders: submittedOrders.length,
    invoicedSales: invoicedSales.length,
    revenue: Math.round(revenue * 100) / 100,
    aov: Math.round(aov * 100) / 100,
    conversion: totalSessions ? Math.round((invoicedSales.length / totalSessions) * 10000) / 100 : 0
  };
  const funnel = {
    pageViews: eventMap.page_view?.sessions || totalSessions,
    productViews: eventMap.product_view?.sessions || 0,
    addToCart: eventMap.add_to_cart?.sessions || 0,
    checkoutStarted: eventMap.checkout_started?.sessions || 0,
    submittedOrders: submittedOrders.length,
    invoicedSales: invoicedSales.length
  };

  return AnalyticsMonthlyArchive.findOneAndUpdate(
    { month },
    {
      $set: {
        periodStart: start,
        periodEnd: end,
        summary,
        funnel,
        sources,
        topProducts: topProducts.map(x => ({ title: x._id || 'منتج', qty: x.qty || 0, revenue: Math.round(Number(x.revenue || 0) * 100) / 100 })),
        topPages: topPages.map(x => ({ path: x._id || '/', views: x.views || 0 })),
        generatedAt: new Date(),
        updatedAt: new Date()
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
}

// دالة لجلب أو إنشاء وثيقة الإعدادات الافتراضية
async function getOrCreateSettings() {
  let settings = await Settings.findOne();
  if (!settings) {
    settings = new Settings({ 
      defaultProductImage: '',
      lightHeroImage: 'main-banner.webp',
      darkHeroImage: 'main-banner.webp'
    });
    await settings.save();
    return settings;
  }

  // ترحيل القيم القديمة التي كانت تشير إلى ملف PNG غير موجود.
  let changed = false;
  if (!settings.lightHeroImage || settings.lightHeroImage === 'main-banner.png') {
    settings.lightHeroImage = 'main-banner.webp';
    changed = true;
  }
  if (!settings.darkHeroImage || settings.darkHeroImage === 'main-banner.png') {
    settings.darkHeroImage = 'main-banner.webp';
    changed = true;
  }
  if (settings.defaultProductImage && /placehold\.co|No\+Image/i.test(settings.defaultProductImage)) {
    settings.defaultProductImage = '';
    changed = true;
  }
  if (changed) await settings.save();
  return settings;
}

function normalizePhoneNumber(value) {
  return String(value || '').replace(/\D/g, '').slice(0, 20);
}

function normalizePublicUrl(value, allowedHosts = []) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw, 'https://technology-store-eg.vercel.app');
    if (!['https:', 'http:'].includes(parsed.protocol)) return '';
    if (allowedHosts.length && !allowedHosts.some(host => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`))) return '';
    // Preserve relative internal links when the user entered one.
    if (raw.startsWith('/')) return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    return parsed.toString();
  } catch (_) {
    return '';
  }
}
function safeMerchPriority(value) { const n = Number(value); return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0; }
function safeMerchTier(value) { return ['hero', 'normal', 'accessory'].includes(value) ? value : 'normal'; }

function parseBool(value) {
  return value === true || value === 'true' || value === '1' || value === 1 || value === 'on';
}
function parseOptionalDate(value) {
  const raw = String(value || '').trim();
  if (!raw) return undefined;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? undefined : d;
}
function normalizeStringList(value, maxItems = 20) {
  const source = Array.isArray(value) ? value : String(value || '').split(/[,\n]/);
  return [...new Set(source.map(v => String(v).trim()).filter(Boolean))].slice(0, maxItems);
}
function escapeRegexLiteral(value = '') { return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// M3: only errors that were thrown on purpose for the user (statusCode < 500) may show their message; anything else is generic.
function safeMsg(err, fallback) { return err && err.statusCode && err.statusCode < 500 && err.message ? err.message : fallback; }
function posReason(err) { return err && ['ValidationError', 'CastError', 'MongoServerError', 'MongoError', 'MongooseError'].includes(err.name) ? 'فشل حفظ الصنف' : String((err && err.message) || 'فشل').slice(0, 300); }
function sanitizePlainText(value, maxLength = 500) {
  return String(value || '').replace(/[<>]/g, '').trim().slice(0, maxLength);
}

// C5 helpers: strict input shaping for public analytics endpoints.
function safeToken(value, max = 80) { return String(value || '').replace(/[^A-Za-z0-9 _.:/\-]/g, '').trim().slice(0, max); }
function sanitizeMetadata(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [k, v] of Object.entries(value).slice(0, 20)) {
    if (!/^[A-Za-z0-9_]{1,40}$/.test(k)) continue;          // also rejects '$' and '.' in keys
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string') out[k] = sanitizePlainText(v, 200);
  }
  return out;
}
const MAX_ANALYTICS_KEYS = 2000;
const ANALYTICS_PRODUCT_TYPES = new Set(['views', 'cart_adds', 'whatsapp_orders']);
function cleanVisitorBody(b) {
  return {
    ...b,
    referrer: sanitizePlainText(b.referrer, 1000), landingPage: sanitizePlainText(b.landingPage || b.page || '/', 500), page: sanitizePlainText(b.page || b.landingPage || '/', 500),
    utmSource: safeToken(b.utmSource, 80), utmMedium: safeToken(b.utmMedium, 80), utmCampaign: safeToken(b.utmCampaign, 120),
    utmContent: safeToken(b.utmContent, 120), utmTerm: safeToken(b.utmTerm, 120), shareSource: safeToken(b.shareSource, 50),
    device: sanitizePlainText(b.device, 140), deviceType: sanitizePlainText(b.deviceType, 40), browser: sanitizePlainText(b.browser, 60), os: sanitizePlainText(b.os, 60),
    language: sanitizePlainText(b.language, 30), screen: sanitizePlainText(b.screen, 40), timezone: sanitizePlainText(b.timezone, 80), location: sanitizePlainText(b.location, 120)
  };
}

function normalizeVariants(value) {
  let arr = value;
  if (typeof value === 'string') { try { arr = JSON.parse(value); } catch (_) { arr = []; } }
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, 50).map(v => ({
    label: sanitizePlainText(v?.label || 'الخيار', 40), value: sanitizePlainText(v?.value, 80),
    price: Number.isFinite(Number(v?.price)) ? Math.max(0, Number(v.price)) : undefined,
    oldPrice: Number.isFinite(Number(v?.oldPrice)) ? Math.max(0, Number(v.oldPrice)) : undefined,
    stockQuantity: Math.max(0, Math.floor(Number(v?.stockQuantity) || 0)), sku: sanitizePlainText(v?.sku, 80), image: String(v?.image || '').trim().slice(0, 700)
  })).filter(v => v.value);
}
function safeUrlHost(value) { try { return new URL(String(value || '')).hostname.toLowerCase().replace(/^www\./,''); } catch (_) { return ''; } }
function classifyTrafficSource({ referrer='', utmSource='', utmMedium='', shareSource='' } = {}) {
  const u = String(utmSource || shareSource || '').trim().toLowerCase(); const medium = String(utmMedium || '').trim().toLowerCase(); const host = safeUrlHost(referrer); const hay = `${u} ${host}`;
  if (/whatsapp|wa\.me/.test(hay)) return { source: 'WhatsApp', medium: medium || 'social/share' };
  if (/facebook|fb\.com|m\.facebook/.test(hay)) return { source: 'Facebook', medium: medium || 'social' };
  if (/instagram/.test(hay)) return { source: 'Instagram', medium: medium || 'social' };
  if (/tiktok/.test(hay)) return { source: 'TikTok', medium: medium || 'social' };
  if (/telegram|t\.me/.test(hay)) return { source: 'Telegram', medium: medium || 'social/share' };
  if (/youtube/.test(hay)) return { source: 'YouTube', medium: medium || 'social' };
  if (/google/.test(hay)) return { source: 'Google', medium: medium || 'organic/search' };
  if (/bing/.test(hay)) return { source: 'Bing', medium: medium || 'organic/search' };
  if (u === 'share' || u === 'shared' || shareSource) return { source: shareSource ? `Shared:${shareSource}` : 'Shared link', medium: medium || 'share' };
  if (u) return { source: sanitizePlainText(utmSource || shareSource, 60), medium: medium || 'campaign' };
  if (host) return { source: host, medium: 'referral' };
  return { source: 'Direct', medium: 'direct' };
}
function readGeoFromRequest(req) {
  const dec = (v) => { try { return decodeURIComponent(String(v || '')); } catch (_) { return String(v || ''); } };
  const city = dec(req.headers['x-vercel-ip-city'] || ''); const country = String(req.headers['x-vercel-ip-country'] || '').toUpperCase(); const region = dec(req.headers['x-vercel-ip-country-region'] || '');
  return { city, country, location: [city, region, country].filter(Boolean).join(', ') };
}
async function getShippingQuote(settings, deliveryMethod, governorate, subtotal) {
  if (deliveryMethod === 'pickup') { if (!settings.pickupEnabled) throw Object.assign(new Error('الاستلام من المعرض غير متاح حالياً'), { statusCode: 400 }); return { amount: 0, zone: null }; }
  if (!settings.isShippingEnabled) throw Object.assign(new Error('الشحن غير متاح حالياً'), { statusCode: 400 });
  const zone = (settings.shippingZones || []).find(z => z.enabled !== false && String(z.name) === String(governorate));
  if (!zone) throw Object.assign(new Error('اختر منطقة شحن متاحة'), { statusCode: 400 });
  const freeThreshold = Math.max(0, Number(settings.freeShippingThreshold) || 0); const amount = freeThreshold > 0 && Number(subtotal) >= freeThreshold ? 0 : Math.max(0, Number(zone.fee) || 0);
  return { amount, zone };
}
async function validateCouponCode(code, subtotal) {
  const clean = String(code || '').trim().toUpperCase(); if (!clean) return { code: '', discount: 0, coupon: null };
  const coupon = await Coupon.findOne({ code: clean, enabled: true }); if (!coupon) throw Object.assign(new Error('كود الخصم غير صالح'), { statusCode: 400 });
  const now = new Date();
  if (coupon.startsAt && coupon.startsAt > now) throw Object.assign(new Error('كود الخصم لم يبدأ بعد'), { statusCode: 400 });
  if (coupon.endsAt && coupon.endsAt < now) throw Object.assign(new Error('انتهت صلاحية كود الخصم'), { statusCode: 400 });
  if (coupon.usageLimit > 0 && coupon.usedCount >= coupon.usageLimit) throw Object.assign(new Error('تم استهلاك الحد الأقصى لهذا الكود'), { statusCode: 400 });
  if (Number(subtotal) < Number(coupon.minSubtotal || 0)) throw Object.assign(new Error(`الحد الأدنى لاستخدام الكود ${coupon.minSubtotal} ج.م`), { statusCode: 400 });
  let discount = coupon.type === 'fixed' ? Number(coupon.value) : Number(subtotal) * Number(coupon.value) / 100; if (coupon.maxDiscount > 0) discount = Math.min(discount, Number(coupon.maxDiscount));
  discount = Math.max(0, Math.min(Number(subtotal), Math.round(discount * 100) / 100)); return { code: clean, discount, coupon };
}
// ---- v2.9.5 occasions ----
const OCCASION_EFFECTS = ['off','snow','hearts','spring','autumn','ramadan','eid','confetti'];
// v2.9.6: visual themes. The storefront maps a theme to banner palette/decor/particles; legacy effects still work.
const OCCASION_THEMES = ['christmas','newyear','ramadan','eidfitr','eidadha','whitefriday','valentine','mothers','school','winter','autumn','custom'];
const OCCASION_EFFECT_THEME = { snow:'winter', hearts:'valentine', spring:'mothers', autumn:'autumn', ramadan:'ramadan', eid:'eidfitr', confetti:'newyear' };
function occasionTheme(o) {
  if (!o) return '';
  const t = String(o.theme || ''); if (OCCASION_THEMES.includes(t)) return t;
  const p = String(o.preset || ''); if (OCCASION_THEMES.includes(p) && p !== 'custom') return p;
  return OCCASION_EFFECT_THEME[o.effect] || '';
}
function occasionStatus(o, now = Date.now()) {
  if (!o || !o.enabled) return 'disabled';
  const s = o.startsAt ? new Date(o.startsAt).getTime() : 0;
  const e = o.endsAt ? new Date(o.endsAt).getTime() : Infinity;
  if (Number.isFinite(s) && now < s) return 'scheduled';
  if (Number.isFinite(e) && now > e) return 'ended';
  return 'active';
}
function occasionStartTime(o) { const t = o && o.startsAt ? new Date(o.startsAt).getTime() : 0; return Number.isFinite(t) ? t : 0; }
// Pick the active occasion for the banner and the one for the effect. Latest start wins; ties go to list order.
function pickActiveOccasion(list, test) {
  const active = (list || []).map((o, i) => ({ o, i })).filter(x => occasionStatus(x.o) === 'active' && test(x.o));
  active.sort((a, b) => occasionStartTime(b.o) - occasionStartTime(a.o) || a.i - b.i);
  return active.length ? active[0].o : null;
}
// Writes the legacy flat fields the storefront already reads, from the active occasions. No-op until occasions were saved once.
function applyOccasionOverlay(data) {
  if (!data || !data.occasionsManaged) return data;
  const list = Array.isArray(data.occasions) ? data.occasions : [];
  const b = pickActiveOccasion(list, o => o.bannerEnabled && o.bannerText);
  const f = pickActiveOccasion(list, o => o.effect && o.effect !== 'off');
  data.promoBannerEnabled = Boolean(b); data.promoBannerActive = Boolean(b);
  data.promoBannerTheme = b ? occasionTheme(b) : '';
  if (b) {
    data.promoBannerText = b.bannerText || ''; data.promoBannerButtonText = b.buttonText || 'اكتشف الآن'; data.promoBannerLink = b.link || '/products';
    data.promoBannerImage = b.image || ''; data.promoBannerStartsAt = b.startsAt || null; data.promoBannerEndsAt = b.endsAt || null;
  }
  data.seasonalEffectEnabled = Boolean(f); data.seasonalEffectActive = Boolean(f);
  data.seasonalTheme = f ? occasionTheme(f) : '';
  if (f) {
    data.seasonalEffect = f.effect; data.seasonalEffectIntensity = f.intensity || 'medium'; data.seasonalMessage = f.message || '';
    data.seasonalEffectStartsAt = f.startsAt || null; data.seasonalEffectEndsAt = f.endsAt || null;
  } else { data.seasonalEffect = 'off'; data.seasonalMessage = ''; }
  data.occasions = list.map(o => ({ ...o, status: occasionStatus(o) }));
  return data;
}
function sanitizeOccasionsInput(raw, existing = []) {
  let arr; try { arr = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (_) { const e = new Error('بيانات المناسبات غير صالحة'); e.statusCode = 400; throw e; }
  if (!Array.isArray(arr)) { const e = new Error('بيانات المناسبات غير صالحة'); e.statusCode = 400; throw e; }
  const old = new Map((existing || []).map(o => [String(o.id), o]));
  const seen = new Set();
  return arr.slice(0, 40).map((x, idx) => {
    x = x && typeof x === 'object' ? x : {};
    let id = String(x.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
    if (!id || seen.has(id)) id = 'oc' + Date.now().toString(36) + idx + Math.random().toString(36).slice(2, 6);
    seen.add(id);
    const rawLink = String(x.link || '').trim();
    const link = rawLink ? (rawLink.startsWith('/') && !rawLink.startsWith('//') ? rawLink.slice(0, 300) : normalizePublicUrl(rawLink)) : '/products';
    if (rawLink && !link) { const e = new Error('رابط الزر غير صالح في مناسبة: ' + sanitizePlainText(x.name, 60)); e.statusCode = 400; throw e; }
    const startsAt = parseOptionalDate(x.startsAt) || null, endsAt = parseOptionalDate(x.endsAt) || null;
    if (startsAt && endsAt && endsAt < startsAt) { const e = new Error('تاريخ النهاية قبل البداية في مناسبة: ' + sanitizePlainText(x.name, 60)); e.statusCode = 400; throw e; }
    const effect = OCCASION_EFFECTS.includes(x.effect) ? x.effect : 'off';
    const theme = OCCASION_THEMES.includes(String(x.theme || '')) ? String(x.theme) : '';
    const prev = old.get(id) || {};
    return {
      id, preset: sanitizePlainText(x.preset, 30) || 'custom', theme, name: sanitizePlainText(x.name, 60) || 'مناسبة',
      enabled: parseBool(x.enabled), startsAt, endsAt,
      bannerEnabled: parseBool(x.bannerEnabled), bannerText: sanitizePlainText(x.bannerText, 220),
      buttonText: sanitizePlainText(x.buttonText, 40) || 'اكتشف الآن', link,
      image: prev.image || '', imagePublicId: prev.imagePublicId || '', imageFrom: sanitizePlainText(x.imageFrom, 40), removeImage: parseBool(x.removeImage),
      effect, intensity: ['low','medium','high'].includes(x.intensity) ? x.intensity : 'medium', message: sanitizePlainText(x.message, 160)
    };
  });
}

function isWindowActive(startAt, endAt) {
  const now = Date.now();
  const start = startAt ? new Date(startAt).getTime() : 0;
  const end = endAt ? new Date(endAt).getTime() : Number.POSITIVE_INFINITY;
  return (!Number.isFinite(start) || now >= start) && (!Number.isFinite(end) || now <= end);
}
function base64UrlToBuffer(value = '') {
  let raw = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  while (raw.length % 4) raw += '=';
  return Buffer.from(raw, 'base64');
}
function toBase64Url(value) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(String(value));
  return buffer.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function pushConfigured() {
  const publicKey = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  if (!publicKey || !privateKey) return false;
  try {
    const pub = base64UrlToBuffer(publicKey);
    const priv = base64UrlToBuffer(privateKey);
    return pub.length === 65 && pub[0] === 4 && priv.length === 32;
  } catch (_) { return false; }
}
function buildVapidAuthorization(endpoint) {
  if (!pushConfigured()) throw new Error('VAPID keys are not configured');
  const publicKey = String(process.env.VAPID_PUBLIC_KEY).trim();
  const privateKey = String(process.env.VAPID_PRIVATE_KEY).trim();
  const pub = base64UrlToBuffer(publicKey);
  const priv = base64UrlToBuffer(privateKey);
  const jwk = {
    kty: 'EC', crv: 'P-256',
    x: toBase64Url(pub.subarray(1, 33)),
    y: toBase64Url(pub.subarray(33, 65)),
    d: toBase64Url(priv)
  };
  const key = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  const header = toBase64Url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payload = toBase64Url(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + (11 * 60 * 60),
    sub: String(process.env.VAPID_SUBJECT || 'mailto:technology.store.official1@gmail.com')
  }));
  const unsigned = `${header}.${payload}`;
  const signature = crypto.sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${toBase64Url(signature)}, k=${publicKey}`;
}
function isTrustedPushEndpoint(endpoint = '') {
  try {
    const url = new URL(String(endpoint));
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return host === 'fcm.googleapis.com' || host.endsWith('.push.services.mozilla.com') || host === 'updates.push.services.mozilla.com' || host === 'web.push.apple.com' || host.endsWith('.notify.windows.com');
  } catch (_) { return false; }
}
async function sendEmptyWebPush(endpoint) {
  if (!isTrustedPushEndpoint(endpoint)) throw new Error('Untrusted push endpoint');
  if (typeof fetch !== 'function') throw new Error('Server fetch is unavailable');
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'TTL': '120', 'Urgency': 'normal', 'Authorization': buildVapidAuthorization(endpoint) }
  });
  return response.status;
}

let topProductsCache = { data: null, timestamp: 0 };

// --- SSR product routes: /products + human-readable product share links ---
function decodeProductShareCode(value = '') {
  const raw = String(value || '').trim();
  if (/^[a-f0-9]{24}$/i.test(raw)) return raw;
  if (!/^[A-Za-z0-9_-]{16}$/.test(raw)) return '';
  try {
    let base64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4) base64 += '=';
    const hex = Buffer.from(base64, 'base64').toString('hex');
    return /^[a-f0-9]{24}$/i.test(hex) ? hex : '';
  } catch (_) { return ''; }
}
function legacySlugifyProductTitle(title = '') {
  const slug = String(title || 'product')
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 88);
  return slug || 'product';
}

const ARABIC_TO_LATIN = { 'ا':'a','أ':'a','إ':'e','آ':'a','ء':'','ؤ':'o','ئ':'e','ب':'b','ت':'t','ث':'th','ج':'j','ح':'h','خ':'kh','د':'d','ذ':'z','ر':'r','ز':'z','س':'s','ش':'sh','ص':'s','ض':'d','ط':'t','ظ':'z','ع':'','غ':'gh','ف':'f','ق':'q','ك':'k','ل':'l','م':'m','ن':'n','ه':'h','ة':'a','و':'w','ي':'y','ى':'a','٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9' };
function slugifyProductTitle(title = '') {
  const base = String(title || 'product')
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
    const asciiOnly = base.replace(/[\u0600-\u06FF]+/g, ' ');
    const hasLatinWord = /[a-z]{2,}/.test(asciiOnly);
    const latin = hasLatinWord ? asciiOnly : base.replace(/[\u0600-\u06FF]/g, ch => ARABIC_TO_LATIN[ch] || '');
  let slug = latin.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-');
  if (slug.length > 60) slug = slug.slice(0, 60).replace(/-[^-]*$/, '') || slug.slice(0, 60);
  return slug.replace(/^-+|-+$/g, '') || 'product';
}
function escapeHtmlAttr(value = '') {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
// M4: JSON that is embedded inside a <script> block. '<', '>', '&' and the JS line separators are written as \uXXXX
// escapes, so a value such as "</script><img onerror=...>" can never close the block (the JSON stays valid).
function jsonForHtml(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}
function productSlugMatches(title, slug) {
  const s = String(slug || '').toLowerCase();
  return slugifyProductTitle(title) === s || legacySlugifyProductTitle(title) === String(slug || '').toLowerCase();
}
// v2.9.13: /products/<product-name> needs to know which product a name belongs to.
// One small cached index (id + title + sku) does that in memory, so a catalog URL never
// scans the collection on every request (that scan used to happen for /p/ links only).
let productSlugIndexCache = { at: 0, rows: null };
let productSlugIndexPending = null;
const PRODUCT_SLUG_INDEX_TTL_MS = 5 * 60 * 1000;
async function getProductSlugIndex() {
  const fresh = productSlugIndexCache.rows && (Date.now() - productSlugIndexCache.at) < PRODUCT_SLUG_INDEX_TTL_MS;
  if (fresh) return productSlugIndexCache.rows;
  if (productSlugIndexPending) return productSlugIndexPending;
  productSlugIndexPending = (async () => {
    try {
      const rows = await Product.find({ isHidden: { $ne: true } })
        .select('_id title sku')
        .limit(5000)
        .lean();
      productSlugIndexCache = { at: Date.now(), rows };
      return rows;
    } finally {
      productSlugIndexPending = null;
    }
  })();
  return productSlugIndexPending;
}
// Shared by /p/<slug> (old links) and /products/<slug> (v2.9.13).
async function resolveSharedProduct(slugOrLegacyCode = '', ref = '') {
  await ensureDBConnection();
  const slug = decodeURIComponent(String(slugOrLegacyCode || '')).trim();
  const reference = decodeURIComponent(String(ref || '')).trim();
  const visible = { isHidden: { $ne: true } };

  // Backward compatibility with V6.2 /p/:shortCode links.
  if (!reference) {
    const legacyId = decodeProductShareCode(slug);
    if (legacyId && mongoose.isValidObjectId(legacyId)) {
      const byLegacyCode = await Product.findOne({ _id: legacyId, ...visible }).lean();
      if (byLegacyCode) return byLegacyCode;
    }
  }

  if (reference) {
    const bySku = await Product.findOne({ sku: reference, ...visible }).lean();
    if (bySku && productSlugMatches(bySku.title, slug)) return bySku;

    const refId = decodeProductShareCode(reference);
    if (refId && mongoose.isValidObjectId(refId)) {
      const byId = await Product.findOne({ _id: refId, ...visible }).lean();
      if (byId && productSlugMatches(byId.title, slug)) return byId;
    }
  }

  // Human-readable link such as /products/flash-kingston-128.
  // We resolve it without changing any stored product data.
  const rows = await getProductSlugIndex();
  const hit = rows.find(row => productSlugMatches(row.title, slug));
  if (!hit) return null;
  return Product.findOne({ _id: hit._id, ...visible }).lean();
}
async function renderProductsPage(req, res, productIdOverride = '', productOverride = null, options = {}) {
  // direct: /p/... renders as a standalone product page. /products/<slug> (v2.9.13) opens
  // the same product modal over the catalog instead, so the catalog stays behind it.
  const directMode = options.direct !== false;
  try {
    const htmlPath = path.join(__dirname, '../products_page.html');
    let html = fs.readFileSync(htmlPath, 'utf-8');
    const productId = productIdOverride || String(req.query.id || '');
    if (productId && mongoose.isValidObjectId(productId)) {
      try {
        await ensureDBConnection();
        const product = productOverride || await Product.findById(productId).lean();
        if (product && product.isHidden !== true) {
          const seoTitleRaw = product.seoTitle || `${product.title} | TECHNOLOGY`;
          const safeTitle = escapeHtmlAttr(seoTitleRaw);
          const priceText = Number.isFinite(Number(product.price)) ? `${Number(product.price).toLocaleString('en-US')} ج.م` : '';
          const fallbackDescription = [
            product.seoDescription,
            Array.isArray(product.description) ? product.description.slice(0, 3).join(' • ') : '',
            priceText ? `السعر: ${priceText}` : '',
            product.category ? `قسم: ${product.category}` : ''
          ].filter(Boolean).join(' • ').slice(0, 180);
          const safeDescription = escapeHtmlAttr(fallbackDescription);
          let image = product.image || 'logo.webp';
          if (image.startsWith('/')) image = `https://${req.get('host')}${image}`;
          else if (!image.startsWith('http')) image = `https://${req.get('host')}/${image}`;
          const canonicalUrl = `https://${req.get('host')}${options.canonicalPath || req.path}`;
          html = html.replace(/<title>.*?<\/title>/, () => `<title>${safeTitle}</title>`);
          html = html.replace(/<meta name="description" content=".*?">/, () => `<meta name="description" content="${safeDescription}">`);
          html = html.replace(/<meta property="og:title" content=".*?">/, () => `<meta property="og:title" content="${safeTitle}">`);
          html = html.replace(/<meta property="og:description" content=".*?">/, () => `<meta property="og:description" content="${safeDescription}">`);
          html = html.replace(/<meta property="og:image" content=".*?">/, () => `<meta property="og:image" content="${escapeHtmlAttr(image)}">`);
          if (/<meta property="og:url"/.test(html)) html = html.replace(/<meta property="og:url" content=".*?">/, () => `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}">`);
          else html = html.replace('</head>', () => `    <meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}">\n</head>`);
          // v2.9.13: one canonical only. The page template ships /products; a product page must
          // replace it instead of adding a second canonical tag.
          html = html.replace(/<link rel="canonical" href=".*?">/, () => `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}">`);
          const schemaProduct = {
            '@context': 'https://schema.org', '@type': 'Product', name: product.title,
            image: [image, ...(product.additionalImages || []).map(i => i.url).filter(Boolean)].slice(0, 5),
            description: fallbackDescription, sku: product.sku || undefined,
            brand: product.publicBrand ? { '@type': 'Brand', name: product.publicBrand } : undefined,
            offers: { '@type': 'Offer', url: canonicalUrl, priceCurrency: 'EGP', price: Number(product.price) || 0,
              availability: Number(product.stockQuantity) > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' }
          };
          const extraHead = `    <meta name="twitter:card" content="summary_large_image">\n` +
            `    <meta name="twitter:title" content="${safeTitle}">\n` +
            `    <meta name="twitter:description" content="${safeDescription}">\n` +
            `    <meta name="twitter:image" content="${escapeHtmlAttr(image)}">\n` +
            `    <script type="application/ld+json">${jsonForHtml(schemaProduct)}</script>\n` +
            `    <script>window.__SHARED_PRODUCT_ID__=${jsonForHtml(String(product._id))};` +
            (directMode ? 'window.__DIRECT_PRODUCT_MODE__=true;' : '') + `</script>\n`;
          html = html.replace('</head>', () => extraHead + '</head>');
        }
      } catch (e) { console.error('SSR OG Tags DB Error:', e.message); }
    } else if (!productId) {
      const topProducts = topProductsCache.data || [];
      if (topProducts.length > 0) {
        let preloadTags = '';
        topProducts.slice(0, 2).forEach(p => {
          if (p.image && !p.image.includes('placehold.co')) {
            // v2.9.14: match the URL app.js builds for the card image (getOptimizedImageUrl(…, 400, 400)),
            // otherwise the preload is thrown away and the LCP image is discovered late.
            const url = p.image.replace('/upload/', '/upload/w_400,h_400,c_fit,q_auto:good,f_auto/');
            preloadTags += `<link rel="preload" as="image" href="${escapeHtmlAttr(url)}" fetchpriority="high">\n`;
          }
        });
        html = html.replace('</head>', () => `    ${preloadTags}</head>`);
      }
    }
    res.send(html);
  } catch (err) {
    console.error('SSR File Error:', err);
    res.status(503).send('<html dir="rtl"><body><h2>عذراً، مشكلة في الخادم. يرجى التحديث.</h2><button onclick="location.reload()">تحديث</button></body></html>');
  }
}
app.get('/robots.txt', (req,res)=>{res.type('text/plain').send('User-agent: *\nAllow: /\nSitemap: https://technology-store-eg.vercel.app/sitemap.xml\n');});
app.get('/sitemap.xml', async(req,res)=>{try{const products=await Product.find({isHidden:{$ne:true}}).select('title sku updatedAt createdAt').sort({createdAt:-1}).limit(10000).lean();const base='https://technology-store-eg.vercel.app';const sectionUrls=Object.keys(SECTION_META).map(slug=>`${base}/products/${slug}`);
const productUrls=[...new Set(products.map(x=>`${base}/products/${encodeURIComponent(slugifyProductTitle(x.title))}`))];
const urls=[`${base}/`,`${base}/products`,`${base}/services`,`${base}/maintenance`,`${base}/programs`,`${base}/privacy`,`${base}/shipping-policy`,`${base}/returns-policy`,`${base}/warranty`,`${base}/terms`].concat(sectionUrls,productUrls);const xml='<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+urls.map(u=>`<url><loc>${u.replace(/&/g,'&amp;')}</loc></url>`).join('')+'</urlset>';res.type('application/xml').send(xml);}catch(err){res.status(500).type('text/plain').send('sitemap unavailable');}});
function renderPolicyPage(res,title,body){const logo='/logo.webp';res.type('html').send(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | Technology Store</title><style>body{margin:0;font-family:Cairo,Arial;background:#0f1519;color:#e8f1f7;line-height:1.9}.wrap{max-width:900px;margin:auto;padding:28px 18px 70px}.head{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #24333d;padding-bottom:18px}.head img{height:52px}.head a{color:#77c9ff;text-decoration:none}.card{margin-top:28px;background:#141d23;border:1px solid #263640;border-radius:18px;padding:26px}.card h1{font-size:28px;margin:0 0 14px;color:#77c9ff}.card h2{font-size:18px;margin-top:24px}.card p,.card li{color:#c8d4db}.back{display:inline-block;margin-top:20px;color:#77c9ff}</style></head><body><div class="wrap"><div class="head"><img src="${logo}" alt="Technology Store"><a href="/">العودة للمتجر</a></div><article class="card"><h1>${title}</h1>${body}</article></div></body></html>`);}
app.get('/privacy',(req,res)=>renderPolicyPage(res,'سياسة الخصوصية','<p>نستخدم البيانات اللازمة لتشغيل المتجر وتنفيذ الطلبات وتحسين الأداء وقياس مصادر الزيارات. لا نبيع بيانات العملاء للمعلنين.</p><h2>البيانات المستخدمة</h2><p>بيانات الطلب، مصدر الزيارة، نوع الجهاز، ومعرّف زيارة تقني لأغراض التحليل والحماية.</p><h2>التواصل</h2><p>يتم استخدام بيانات الاتصال فقط لتنفيذ الطلبات وخدمة ما بعد البيع والتواصل الذي يطلبه العميل.</p>'));
app.get('/shipping-policy',(req,res)=>renderPolicyPage(res,'سياسة الشحن والتوصيل','<p>تظهر تكلفة الشحن والمدة المتوقعة أثناء إتمام الطلب حسب المنطقة المختارة. قد تتغير المدة في المواسم أو الظروف الاستثنائية.</p><h2>الاستلام من المعرض</h2><p>يمكن اختيار الاستلام من المعرض عند توفره بدون رسوم شحن.</p>'));
app.get('/returns-policy',(req,res)=>renderPolicyPage(res,'سياسة الاستبدال والاسترجاع','<p>يمكن تقديم طلب استبدال أو استرجاع من خلال تتبع الطلب. تتم مراجعة الحالة والمنتج وفق الضمان وحالة المنتج وسياسة المتجر.</p>'));
app.get('/warranty',(req,res)=>renderPolicyPage(res,'سياسة الضمان','<p>مدة وشروط الضمان تختلف حسب المنتج وتظهر في صفحة المنتج أو فاتورة الطلب عند توفرها. يحتفظ العميل برقم الطلب كمرجع للخدمة.</p>'));
app.get('/terms',(req,res)=>renderPolicyPage(res,'الشروط والأحكام','<p>باستخدام المتجر وإرسال الطلب يوافق العميل على صحة بيانات الطلب وطريقة الاستلام المختارة. الأسعار والمخزون المعروضان يخضعان للتحديث الفعلي.</p>'));

// Pretty campaign links: keep clean URLs such as /facebook, /instagram-products,
// /facebook-services and /instagram-products-launch without returning a Vercel 404.
// Vercel sends these routes to this server function; the browser URL stays unchanged
// so app.js can still attribute the visit to the correct source/campaign.
function renderPrettyCampaignPage(req, res) {
  try {
    const slug = decodeURIComponent(String(req.path || '/'))
      .replace(/^\/+|\/+$/g, '')
      .toLowerCase();
    const bits = slug.split('-').filter(Boolean);
    const destination = bits.includes('products') ? 'products' : bits.includes('services') ? 'services' : 'home';

    if (destination === 'products') return renderProductsPage(req, res);

    const fileName = destination === 'services' ? 'services.html' : 'index.html';
    const filePath = path.join(__dirname, '..', fileName);
    const html = fs.readFileSync(filePath, 'utf-8');
    res.type('html').send(html);
  } catch (err) {
    console.error('Pretty campaign route error:', err);
    res.redirect('/');
  }
}
app.get(/^\/(?:facebook|instagram|whatsapp|tiktok|telegram|youtube|qr)(?:-[a-z0-9_-]+)*\/?$/i, renderPrettyCampaignPage);
app.get(/^\/campaign-[a-z0-9_-]+\/?$/i, renderPrettyCampaignPage);

// Public short links retain their URL for attribution and resolve filters in app.js.
app.get(/^\/offers\/?$/i, (req, res) => renderProductsPage(req, res));
app.get(/^\/c\/[^/]+\/?$/i, (req, res) => renderProductsPage(req, res));
app.get('/products', (req, res) => renderProductsPage(req, res));
// Clean section links: /products/laptops, /products/offers, ... (v2.9.10).
// The slug -> name map MUST match share.js (SECTION_SLUG_BY_NAME / resolveSectionSlug).
// Unknown slugs still open the catalog, so no shared link ever breaks.
const SECTION_META = {
  offers: { title: 'العروض والخصومات', desc: 'أحدث العروض والخصومات على أجهزة الكمبيوتر والمراقبة من TECHNOLOGY.' },
  laptops: { title: 'لابتوبات', desc: 'لابتوبات للدراسة والشغل والجيمنج من TECHNOLOGY.' },
  desktops: { title: 'تجميعات كمبيوتر', desc: 'تجميعات جيمنج ومونتاج مجهزة بالكامل من TECHNOLOGY.' },
  monitors: { title: 'شاشات', desc: 'شاشات للمكتب والجيمنج والمونتاج من TECHNOLOGY.' },
  accessories: { title: 'إكسسوارات', desc: 'إكسسوارات ومستلزمات الكمبيوتر من TECHNOLOGY.' },
  networking: { title: 'شبكات', desc: 'راوترات وسويتشات وتجهيزات شبكات من TECHNOLOGY.' },
  surveillance: { title: 'أنظمة المراقبة', desc: 'كاميرات مراقبة وتجهيزات أمنية متكاملة من TECHNOLOGY.' }
};
function renderSectionPage(req, res, slug, meta) {
  try {
    const htmlPath = path.join(__dirname, '../products_page.html');
    let html = fs.readFileSync(htmlPath, 'utf-8');
    const pageTitle = `${meta.title} | TECHNOLOGY`;
    const canonical = `https://${req.get('host')}/products/${encodeURIComponent(slug)}`;
    html = html.replace(/<title>.*?<\/title>/, () => `<title>${escapeHtmlAttr(pageTitle)}</title>`);
    html = html.replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${escapeHtmlAttr(meta.desc)}">`);
    html = html.replace(/<meta property="og:title" content=".*?">/, () => `<meta property="og:title" content="${escapeHtmlAttr(pageTitle)}">`);
    html = html.replace(/<meta property="og:description" content=".*?">/, () => `<meta property="og:description" content="${escapeHtmlAttr(meta.desc)}">`);
    html = html.replace(/<link rel="canonical" href=".*?">/, () => `<link rel="canonical" href="${escapeHtmlAttr(canonical)}">`);
    res.send(html);
  } catch (err) {
    console.error('Section route error:', err);
    renderProductsPage(req, res);
  }
}
// v2.9.13: /products/<product-name> opens that product in the catalog and renders its own
// title/description/OG tags, so a shared link shows the product name.
// /products/<section> keeps the v2.9.10 category page. A known section name always wins
// unless the link carries a product ref (/products/<slug>/<sku>).
app.get('/products/:section/:ref?', async (req, res) => {
  const slug = String(req.params.section || '').toLowerCase();
  const ref = String(req.params.ref || '');
  const meta = SECTION_META[slug];
  if (meta && !ref) return renderSectionPage(req, res, slug, meta);
  try {
    const product = await resolveSharedProduct(slug, ref);
    if (product) {
      const canonicalPath = `/products/${encodeURIComponent(slug)}` + (ref ? `/${encodeURIComponent(ref)}` : '');
      return renderProductsPage(req, res, String(product._id), product, { direct: false, canonicalPath });
    }
  } catch (err) {
    console.error('Product path route error:', err.message);
  }
  if (meta) return renderSectionPage(req, res, slug, meta);
  return renderProductsPage(req, res);
});
app.get('/p/:slug/:ref?', async (req, res) => {
  try {
    const product = await resolveSharedProduct(req.params.slug, req.params.ref || '');
    if (!product) return renderProductsPage(req, res);
    // Old /p/ links keep working, but the canonical URL is the catalog product link.
    const canonicalPath = `/products/${encodeURIComponent(String(req.params.slug || ''))}`
      + (req.params.ref ? `/${encodeURIComponent(String(req.params.ref))}` : '');
    return renderProductsPage(req, res, String(product._id), product, { direct: true, canonicalPath });
  } catch (err) {
    console.error('Shared product route error:', err);
    return renderProductsPage(req, res);
  }
});

// --- الـ API Routes الخاصة بمزامنة برنامج الكاشير (POS) ---

const POS_FAIL_MAX = 30, POS_FAIL_WINDOW_MS = 10 * 60 * 1000;
const sha256 = value => crypto.createHash('sha256').update(String(value)).digest();
async function requirePosApiKey(req, res, next) {
  try {
    res.set('Cache-Control', 'no-store');
    await ensureDBConnection();
    const failKey = `pos-fail:${getClientIp(req) || 'unknown'}`;
    // H2: after too many wrong keys from one IP, stop answering with 401 and return 429 instead.
    let fails = 0; try { fails = await rateLimitPeek(failKey); } catch (_) {}
    if (fails >= POS_FAIL_MAX) return res.status(429).json({ message: 'طلبات كثيرة جداً، حاول مرة أخرى بعد قليل.' });
    const settings = await Settings.findOne().maxTimeMS(5000).lean();
    const configured = (settings && settings.posApiKey) ? String(settings.posApiKey).trim() : String(process.env.POS_API_KEY || '').trim();
    // Header only (query strings end up in logs); arrays/objects are rejected.
    const rawHeader = req.headers['x-pos-api-key'];
    const supplied = typeof rawHeader === 'string' ? rawHeader.trim() : '';

    if (!configured) {
      return res.status(503).json({ message: "لم يتم إعداد مفتاح ربط الـ POS على السيرفر" });
    }
    if (!supplied || !crypto.timingSafeEqual(sha256(supplied), sha256(configured))) {
      try { await rateLimitHit(failKey, POS_FAIL_WINDOW_MS); } catch (_) {}
      return res.status(401).json({ message: "غير صحيح POS مفتاح ربط الـ" });
    }
    next();
  } catch (err) {
    console.error('requirePosApiKey', err);
    return res.status(503).json({ message: "الخدمة غير متاحة حالياً بسبب الضغط، يرجى المحاولة لاحقاً" });
  }
}

// POS sync protocol v2: authenticated creation + price/stock updates.
const POS_SYNC_VERSION = 2;
const posText = value => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
const posId = value => { const n = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN; return Number.isSafeInteger(n) && n > 0 ? n : null; };
const posSkuKey = value => posText(value).toLowerCase();
const posNumber = value => value == null || value === '' ? null : (typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN);
const posBool = value => value === true || value === 1 || value === '1' || value === 'true';

app.get('/api/pos/ping', requirePosApiKey, async (req, res) => {
  try {
    const [products, pendingOrders] = await Promise.all([
      Product.countDocuments(),
      Order.countDocuments({ status: { $in: ['pending','received_by_pos'] }, $or: [{ posInvoiceId: '' }, { posInvoiceId: null }, { posInvoiceId: { $exists: false } }] })
    ]);
    res.set('Cache-Control', 'no-store').json({ ok: true, service: 'technology-store-pos-link', products, pendingOrders, syncVersion: POS_SYNC_VERSION, canCreateProducts: true, serverTime: new Date().toISOString() });
  } catch (err) { (console.error('[pos-error]', err), res.status(500).json({ ok: false, error: 'Internal server error' })); }
});

// Keep the legacy response shape for older POS builds.
app.get('/api/pos/products', requirePosApiKey, async (req, res) => {
  try {
    const products = await Product.find({}).select('sku posItemId price stockQuantity oldPrice barcode quantity is_on_offer offer_price -_id').lean();
    res.set('Cache-Control', 'no-store').json(products);
  } catch (err) { (console.error('[pos-error]', err), res.status(503).json({ ok: false, error: 'Internal server error' })); }
});

// Authenticated complete state (including hidden/out-of-stock products).
app.get('/api/pos/products/state', requirePosApiKey, async (req, res) => {
  try {
    const rows = await Product.find({}).select('posItemId sku title category price oldPrice stockQuantity description warranty brand image isHidden visibilityManuallySet -_id').lean();
    const products = rows.map(p => ({ ...p, oldPrice: p.oldPrice ?? null, isActive: p.isHidden !== true }));
    res.set('Cache-Control', 'no-store').json({ ok: true, syncVersion: POS_SYNC_VERSION, canCreateProducts: true, products });
  } catch (err) { res.status(503).json({ ok: false, message: 'تعذر قراءة حالة الأصناف' }); }
});

const handlePosSync = async (req, res) => {
  const started = Date.now();
  try {
    const products = req.body?.products;
    if (!Array.isArray(products) || products.length > 5000) return res.status(400).json({ ok: false, message: 'يجب إرسال مصفوفة أصناف (حتى 5000 صنف)' });
    const existing = await Product.find({}).select('sku posItemId price stockQuantity costPrice source').lean();
    const byId = new Map(), bySku = new Map();
    const add = (map, key, p) => { if (key) { if (!map.has(key)) map.set(key, []); map.get(key).push(p); } };
    for (const p of existing) { add(byId, posId(p.posItemId), p); add(bySku, posSkuKey(p.sku), p); }
    const inputIds = new Map(), inputSkus = new Map();
    for (const raw of products) {
      const id = posId(raw?.posItemId), sku = posSkuKey(posText(raw?.barcode) || posText(raw?.sku) || (id ? `POS-${id}` : ''));
      if (id) inputIds.set(id, (inputIds.get(id) || 0) + 1);
      if (sku) inputSkus.set(sku, (inputSkus.get(sku) || 0) + 1);
    }
    let created = 0, updated = 0, unchanged = 0, failed = 0;
    const details = [];
    const categoryTasks = new Map();
    async function ensureCategory(name) {
      if (!categoryTasks.has(name)) categoryTasks.set(name, Category.updateOne({ name }, { $setOnInsert: { name } }, { upsert: true }).catch(err => { if (err.code !== 11000) throw err; }));
      await categoryTasks.get(name);
    }
    const touched = new Set();
    const plans = [];
    for (const item of products) {
      const id = posId(item?.posItemId);
      const sku = posText(item?.barcode) || posText(item?.sku) || (id ? `POS-${id}` : '');
      const key = id ? `id:${id}` : `sku:${posSkuKey(sku)}`;
      const title = posText(item?.title ?? item?.name);
      const detail = { key, sku, title };
      try {
        if (!item || typeof item !== 'object' || !sku || sku.length > 200 || (item.posItemId != null && !id)) throw new Error('كود الصنف أو معرف POS غير صالح');
        if ((id && inputIds.get(id) > 1) || inputSkus.get(posSkuKey(sku)) > 1) throw new Error('كود أو معرف مكرر في بيانات POS');
        const ids = id ? (byId.get(id) || []) : [];
        const skus = bySku.get(posSkuKey(sku)) || [];
        if (ids.length > 1 || skus.length > 1 || (ids.length && skus.length && String(ids[0]._id) !== String(skus[0]._id))) throw new Error('تعارض المعرف والباركود أو تكرار الصنف في الموقع');
        const current = ids[0] || skus[0];
        if (current && id && posId(current.posItemId) && posId(current.posItemId) !== id) throw new Error('الباركود مرتبط بمعرف POS مختلف');
        if (current && touched.has(String(current._id))) throw new Error('أكثر من صنف POS يطابق نفس المنتج');
        if (current) touched.add(String(current._id));
        // The POS owns the selling price and nothing else here. Its oldPrice is ignored and no
        // longer stored: offers belong to the site (offerPrice + discountExpiresAt), and the POS
        // must never read or write those two fields.
        const modernPrice = Object.prototype.hasOwnProperty.call(item, 'oldPrice');
        const regular = posNumber(item.sale_price_piece ?? item.salePrice ?? item.sale_price ?? item.price);
        let price = regular;
        if (modernPrice) { price = posNumber(item.price ?? regular); }
        else if (posBool(item.is_on_offer ?? item.isOnOffer)) { const offer = posNumber(item.offer_price ?? item.offerPrice); if (offer !== null && offer < regular) { price = offer; } }
        const stock = posNumber(item.quantity ?? item.stockQuantity);
        const cost = posNumber(item.cost_price_piece ?? item.costPrice ?? item.cost_price ?? item.purchasePrice ?? item.purchase_price);
        if ([price, stock, cost].some(v => v !== null && !Number.isFinite(v)) || price < 0 || cost < 0) throw new Error('سعر أو كمية غير صالحة');
        if (stock === null || price === null) throw new Error('السعر والكمية مطلوبان');
        if (!current && !title) throw new Error('اسم الصنف مطلوب لإنشاء منتج جديد');
        const generated = item.skuGenerated === true || (id && sku.toUpperCase() === `POS-${id}`);
        const finalSku = generated && current && posText(current.sku) ? posText(current.sku) : sku;
        const set = { sku: finalSku, price, stockQuantity: Math.max(0, stock), source: 'pos' };
        if (id) set.posItemId = id;
        if (cost !== null) set.costPrice = cost;
        const changed = current ? Object.keys(set).filter(k => current[k] !== set[k]) : [];
        const category = sanitizePlainText(item.category, 200) || 'غير مصنف';
        const insert = { title: sanitizePlainText(title, 500), category,
          description: (Array.isArray(item.description) ? item.description : posText(item.description).split(/\r?\n/)).map(v => sanitizePlainText(v, 2000)).filter(Boolean).slice(0, 100),
          image: /^https?:\/\//i.test(posText(item.image)) ? posText(item.image).slice(0, 2000) : '/assets/no-image.svg',
          warranty: sanitizePlainText(item.warranty, 100), isHidden: item.isActive === false };
        // POS brand currently contains supplier data: never expose it as publicBrand.
        if (!current && !insert.title) throw new Error('اسم الصنف غير صالح');
        plans.push({ current, set, changed, insert, detail, category });
      } catch (err) { failed++; details.push({ ...detail, action: 'failed', reason: posReason(err) }); }
    }
    async function apply(plan) {
      const { current, set, changed, insert, detail, category } = plan;
      try {
        if (current && !changed.length) { unchanged++; return; }
        // No $unset of oldPrice any more: the POS neither sets nor clears it. Legacy values stay
        // readable and untouched, and a sync can never wipe an offer or an old price again.
        const update = { $set: { ...set, lastSyncedAt: new Date() } };
        if (!current) {
          await ensureCategory(category);
          update.$setOnInsert = insert;
        }
        const filter = current ? { _id: current._id } : (set.posItemId ? { posItemId: set.posItemId } : { sku: set.sku });
        const result = await Product.updateOne(filter, update, { upsert: !current, runValidators: true, setDefaultsOnInsert: true });
        if (result.upsertedCount) { created++; details.push({ ...detail, action: 'created' }); }
        else if (result.matchedCount) { updated++; details.push({ ...detail, action: 'updated', fields: changed.length ? changed : ['price', 'stockQuantity'] }); }
        else throw new Error('المنتج لم يعد موجودًا أثناء المزامنة');
      } catch (err) { failed++; details.push({ ...detail, action: 'failed', reason: err.code === 11000 ? 'تعارض كود أثناء الحفظ' : posText(posReason(err)).slice(0, 300) }); }
    }
    // Bounded parallel writes to avoid hundreds of sequential round trips.
    for (let i = 0; i < plans.length; i += 5) await Promise.all(plans.slice(i, i + 5).map(apply));
    details.sort((a,b) => (a.action === 'failed' ? 0 : 1) - (b.action === 'failed' ? 0 : 1));
    res.json({ ok: failed === 0, syncVersion: POS_SYNC_VERSION, canCreateProducts: true, received: products.length, processed: products.length, created, updated, unchanged, skipped: 0, failed, upserted: created, modified: updated, details, durationMs: Date.now() - started, syncedAt: new Date().toISOString() });
  } catch (err) {
    console.error('POS Sync Error:', err);
    res.status(500).json({ ok: false, message: 'تعذر تنفيذ مزامنة الأصناف' });
  }
};
app.post('/api/pos/products/sync', requirePosApiKey, handlePosSync);
app.post('/api/pos-sync', requirePosApiKey, handlePosSync);


// 3. جلب طلبات الموقع داخل البرنامج
app.get('/api/pos/orders', requirePosApiKey, async (req, res) => {
  try {
    const status = String(req.query.status || 'awaiting_invoice').trim();
    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit) || 500));
    const filter = status === 'awaiting_invoice'
      ? { status: { $in: ['pending','received_by_pos'] }, $or: [{ posInvoiceId: '' }, { posInvoiceId: null }, { posInvoiceId: { $exists: false } }] }
      : { status };

    const orders = await Order.find(filter).limit(limit).sort({ createdAt: 1 });
    
    const formattedOrders = orders.map(order => ({
      _id: order._id.toString(),
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      customerAddress: order.customerAddress,
      notes: order.notes,
      deliveryMethod: order.deliveryMethod,
      governorate: order.governorate,
      area: order.area,
      shippingAmount: order.shippingAmount,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus || 'pending',
      couponCode: order.couponCode,
      discountAmount: order.discountAmount,
      subtotal: order.subtotal,
      total: order.total,
      status: order.status,
      posInvoiceId: order.posInvoiceId || '',
      invoiceCreatedAt: order.invoiceCreatedAt || null,
      createdAt: order.createdAt.toISOString(),
      items: order.items.map(item => ({
        productId: item.productId ? item.productId.toString() : null,
        posItemId: item.posItemId,
        sku: item.sku,
        title: item.title,
        quantity: item.quantity,
        price: item.price,
        lineTotal: item.lineTotal
      }))
    }));

    res.json({
      ok: true,
      orders: formattedOrders
    });

  } catch (err) {
    (console.error('[pos-error]', err), res.status(500).json({ ok: false, error: 'Internal server error' }));
  }
});

// 4. تحديث حالة طلب الموقع من البرنامج
app.put('/api/pos/orders/:orderId/status', requirePosApiKey, async (req, res) => {
  try {
    const { orderId } = req.params;
    const requestedStatus = String(req.body?.status || '').trim();
    const incomingInvoiceId = sanitizePlainText(req.body?.posInvoiceId, 120);
    const incomingPaymentStatus = String(req.body?.paymentStatus || '').trim();
    const note = sanitizePlainText(req.body?.note, 300);

    const validStatuses = ['pending', 'received_by_pos', 'confirmed', 'processing', 'out_for_delivery', 'completed', 'cancelled'];
    const validPaymentStatuses = ['pending','reserved','paid','cash_on_delivery','cancelled','refunded'];
    if (requestedStatus && !validStatuses.includes(requestedStatus)) {
      return res.status(400).json({ ok: false, message: 'Invalid status' });
    }
    if (incomingPaymentStatus && !validPaymentStatuses.includes(incomingPaymentStatus)) {
      return res.status(400).json({ ok: false, message: 'Invalid paymentStatus' });
    }

    const order = await Order.findById(orderId);
    if (!order) return res.status(404).json({ ok: false, message: 'Order not found' });

    const hadInvoice = Boolean(String(order.posInvoiceId || '').trim());
    if (incomingInvoiceId && order.status === 'cancelled') {
      return res.status(409).json({ ok:false, message:'Cancelled order cannot be invoiced' });
    }
    if (hadInvoice && incomingInvoiceId && String(order.posInvoiceId) !== incomingInvoiceId) {
      return res.status(409).json({ ok:false, message:'Order is already linked to a different POS invoice' });
    }
    if (incomingInvoiceId) {
      order.posInvoiceId = incomingInvoiceId;
      if (!order.invoiceCreatedAt) order.invoiceCreatedAt = new Date();
    }
    const hasInvoice = Boolean(String(order.posInvoiceId || '').trim());

    // Any state that means the order has actually entered the sales flow requires a real POS invoice.
    const invoiceRequiredStatuses = ['confirmed','processing','out_for_delivery','completed'];
    if (requestedStatus && invoiceRequiredStatuses.includes(requestedStatus) && !hasInvoice) {
      return res.status(409).json({ ok: false, message: 'POS invoice is required before confirming/processing this order' });
    }
    if (incomingPaymentStatus && ['reserved','paid','cash_on_delivery','refunded'].includes(incomingPaymentStatus) && !hasInvoice) {
      return res.status(409).json({ ok: false, message: 'POS invoice is required before updating payment status' });
    }

    const nextStatus = requestedStatus || (incomingInvoiceId ? 'confirmed' : order.status);
    if (nextStatus !== order.status) {
      order.status = nextStatus;
      order.statusHistory = Array.isArray(order.statusHistory) ? order.statusHistory : [];
      order.statusHistory.push({ status: nextStatus, at: new Date(), note: note || (hasInvoice ? 'تم تحديث الطلب من Technology POS' : 'تم استلام الطلب داخل Technology POS') });
    } else if (note) {
      order.statusHistory = Array.isArray(order.statusHistory) ? order.statusHistory : [];
      order.statusHistory.push({ status: order.status, at: new Date(), note });
    }

    if (incomingPaymentStatus) {
      order.paymentStatus = incomingPaymentStatus;
      order.paymentStatusUpdatedAt = new Date();
    }

    // Important: website stock is NEVER changed here. POS remains the only inventory authority.
    order.stockReservationStatus = 'none';
    order.stockReservedAt = undefined;
    order.stockReservationFinalizedAt = undefined;

    // Count coupon usage only when a real POS invoice is created for the first time.
    if (!hadInvoice && hasInvoice && order.couponCode) {
      await Coupon.updateOne({ code: order.couponCode }, { $inc: { usedCount: 1 } }).catch(() => null);
    }
    if (!hadInvoice && hasInvoice && order.visitorId) {
      await VisitorEvent.create({ visitorId:order.visitorId, sessionId:order.sessionId||'', type:'order_completed', orderNumber:order.orderNumber, value:order.total, metadata:{posInvoiceId:order.posInvoiceId,paymentStatus:order.paymentStatus||'pending'} }).catch(() => null);
    }

    await order.save();

    res.json({
      ok: true,
      message: 'Order updated successfully',
      orderId: order._id,
      orderNumber: order.orderNumber,
      status: order.status,
      paymentStatus: order.paymentStatus,
      posInvoiceId: order.posInvoiceId || '',
      invoiceCreatedAt: order.invoiceCreatedAt || null
    });
  } catch (err) {
    (console.error('[pos-error]', err), res.status(500).json({ ok: false, error: 'Internal server error' }));
  }
});

// Dedicated endpoint for the moment Technology POS creates the real sales invoice.
app.post('/api/pos/orders/:orderId/invoice', requirePosApiKey, async (req, res) => {
  try {
    const order = await Order.findById(req.params.orderId);
    if (!order) return res.status(404).json({ ok:false, message:'Order not found' });
    const posInvoiceId = sanitizePlainText(req.body?.posInvoiceId, 120);
    if (!posInvoiceId) return res.status(400).json({ ok:false, message:'posInvoiceId is required' });
    const paymentStatus = String(req.body?.paymentStatus || 'pending').trim();
    const validPaymentStatuses = ['pending','reserved','paid','cash_on_delivery','cancelled','refunded'];
    if (!validPaymentStatuses.includes(paymentStatus)) return res.status(400).json({ ok:false, message:'Invalid paymentStatus' });

    const hadInvoice = Boolean(String(order.posInvoiceId || '').trim());
    if (order.status === 'cancelled') return res.status(409).json({ ok:false, message:'Cancelled order cannot be invoiced' });
    if (hadInvoice && String(order.posInvoiceId) !== posInvoiceId) return res.status(409).json({ ok:false, message:'Order is already linked to a different POS invoice' });
    order.posInvoiceId = posInvoiceId;
    if (!order.invoiceCreatedAt) order.invoiceCreatedAt = new Date();
    order.paymentStatus = paymentStatus;
    order.paymentStatusUpdatedAt = new Date();
    order.status = 'confirmed';
    order.statusHistory = Array.isArray(order.statusHistory) ? order.statusHistory : [];
    order.statusHistory.push({ status:'confirmed', at:new Date(), note:sanitizePlainText(req.body?.note,300) || `تم إنشاء فاتورة البيع من Technology POS رقم ${posInvoiceId}` });
    order.stockReservationStatus = 'none';
    order.stockReservedAt = undefined;
    order.stockReservationFinalizedAt = undefined;
    if (!hadInvoice && order.couponCode) await Coupon.updateOne({ code: order.couponCode }, { $inc: { usedCount: 1 } }).catch(() => null);
    if (!hadInvoice && order.visitorId) await VisitorEvent.create({ visitorId:order.visitorId, sessionId:order.sessionId||'', type:'order_completed', orderNumber:order.orderNumber, value:order.total, metadata:{posInvoiceId:order.posInvoiceId,paymentStatus:order.paymentStatus||'pending'} }).catch(() => null);
    await order.save();
    res.json({ ok:true, orderId:order._id, orderNumber:order.orderNumber, status:order.status, paymentStatus:order.paymentStatus, posInvoiceId:order.posInvoiceId, invoiceCreatedAt:order.invoiceCreatedAt });
  } catch (err) {
    (console.error('[pos-error]', err), res.status(500).json({ ok: false, error: 'Internal server error' }));
  }
});

// --- الـ API Routes الخاصة بالمنتجات ---

// إضافة طلب جديد (عبر الموقع)
app.post('/api/orders', orderLimiter, async (req, res) => {
  try {
    await ensureDBConnection();
    const { customerName, customerPhone, customerAddress, notes, paymentMethod, deliveryMethod='pickup', governorate='', area='', couponCode='', visitorId='', sessionId='', checkoutToken='', items } = req.body || {};
    const safeToken = sanitizePlainText(checkoutToken, 160);
    if (safeToken) {
      const existing = await Order.findOne({ checkoutToken: safeToken }).lean();
      if (existing) return res.json({success:true,idempotent:true,message:'تم استلام هذا الطلب بالفعل',orderId:existing.orderNumber,orderNumber:existing.orderNumber,subtotal:existing.subtotal,discountAmount:existing.discountAmount,shippingAmount:existing.shippingAmount,total:existing.total,paymentMethod:existing.paymentMethod,deliveryMethod:existing.deliveryMethod});
    }
    const safeName = sanitizePlainText(customerName, 100); const safePhone = normalizePhoneNumber(customerPhone); const safeAddress = sanitizePlainText(customerAddress, 600);
    if (!safeName || !safePhone) return res.status(400).json({ success:false, message:'الاسم ورقم الهاتف مطلوبان' });
    if (!Array.isArray(items) || items.length === 0 || items.length > 100) return res.status(400).json({ success:false, message:'السلة غير صالحة' });
    let subtotal = 0; const orderItems = [];
    const badCart = () => res.status(400).json({ success:false, message:'السلة غير صالحة' });
    for (const item of items) {
      // M1: only plain, correctly typed identifiers may reach a Mongo filter (objects such as {"$ne":null} are rejected).
      if (!item || typeof item !== 'object' || Array.isArray(item)) return badCart();
      const hasPid = item.productId !== undefined && item.productId !== null && item.productId !== '';
      const hasSku = item.sku !== undefined && item.sku !== null && item.sku !== '';
      const hasPos = item.posItemId !== undefined && item.posItemId !== null && item.posItemId !== '';
      if (hasPid && (typeof item.productId !== 'string' || !/^[a-f0-9]{24}$/i.test(item.productId))) return badCart();
      if (hasSku && (typeof item.sku !== 'string' || item.sku.length > 200)) return badCart();
      let posItemId = null;
      if (hasPos) { posItemId = typeof item.posItemId === 'number' || typeof item.posItemId === 'string' ? Number(item.posItemId) : NaN; if (!Number.isSafeInteger(posItemId) || posItemId <= 0) return badCart(); }
      if (item.variant !== undefined && item.variant !== null && item.variant !== '' && typeof item.variant !== 'string' && !(typeof item.variant === 'object' && !Array.isArray(item.variant) && (item.variant.value === undefined || typeof item.variant.value === 'string'))) return badCart();
      let product = null;
      if (hasPid) product = await Product.findById(item.productId);
      else if (hasSku) product = await Product.findOne({ sku: item.sku });
      else if (hasPos) product = await Product.findOne({ posItemId });
      if (!product || product.isHidden) return res.status(404).json({ success:false, message:`المنتج غير موجود: ${sanitizePlainText(item.title,100)}` });
      const qty = Number(item.quantity); if (!Number.isInteger(qty) || qty < 1 || qty > 99) return res.status(400).json({ success:false, message:`كمية غير صالحة للمنتج: ${product.title}` });
      // The customer is charged what the site showed: the offer price while the offer is live.
      let itemPrice = effectivePrice(product); let stock = Number(product.stockQuantity) || 0; let sku = product.sku || ''; let variantText = '', variantId='', variantValue='';
      if (item.variant && Array.isArray(product.variants) && product.variants.length) {
        const wanted = typeof item.variant === 'object' ? String(item.variant.value || '') : String(item.variant || '');
        const variant = product.variants.find(v => String(v.value) === wanted || String(v.sku) === wanted);
        if (!variant) return res.status(400).json({ success:false, message:`الخيار المحدد غير صالح للمنتج: ${product.title}` });
        itemPrice = Number.isFinite(Number(variant.price)) ? Number(variant.price) : itemPrice; stock = Number(variant.stockQuantity) || 0; sku = variant.sku || sku; variantText = `${variant.label || 'الخيار'}: ${variant.value}`; variantId=String(variant._id||''); variantValue=String(variant.value||'');
      }
      if (stock < qty) return res.status(409).json({ success:false, message:`الكمية المطلوبة غير متاحة للمنتج: ${product.title}${variantText ? ` (${variantText})` : ''}` });
      const lineTotal = itemPrice * qty; subtotal += lineTotal;
      orderItems.push({ productId:product._id,posItemId:product.posItemId,sku,title:product.title,variant:variantText,variantId,variantValue,quantity:qty,price:itemPrice,lineTotal });
    }
    subtotal = Math.round(subtotal*100)/100;
    const settings = await getOrCreateSettings();
    const method = deliveryMethod === 'shipping' ? 'shipping' : 'pickup';
    if (method === 'shipping' && !safeAddress) return res.status(400).json({ success:false, message:'العنوان مطلوب للشحن' });
    const quote = await getShippingQuote(settings, method, governorate, subtotal);
    const coupon = await validateCouponCode(couponCode, subtotal);
    const allowedPayments = [];
    if (settings.paymentCashOnDelivery) allowedPayments.push('cash_on_delivery');
    if (settings.paymentInstapay) allowedPayments.push('instapay');
    if (settings.paymentStorePickup) allowedPayments.push('pay_at_store');
    const pay = allowedPayments.includes(String(paymentMethod)) ? String(paymentMethod) : (method === 'pickup' && settings.paymentStorePickup ? 'pay_at_store' : (settings.paymentCashOnDelivery ? 'cash_on_delivery' : allowedPayments[0]));
    if (!pay) return res.status(400).json({ success:false, message:'لا توجد طريقة دفع متاحة حالياً' });
    const total = Math.max(0, Math.round((subtotal - coupon.discount + quote.amount)*100)/100);
    const orderNumber = `WEB-${new Date().toISOString().replace(/[-:T]/g,'').slice(0,14)}-${crypto.randomInt(100000,1000000)}`;
    const order = new Order({ orderNumber, checkoutToken:safeToken||undefined, customerName:safeName, customerPhone:safePhone, customerAddress:method==='pickup'?'استلام من المعرض':safeAddress, notes:sanitizePlainText(notes,700), visitorId:sanitizePlainText(visitorId,120), sessionId:sanitizePlainText(sessionId,140), deliveryMethod:method, governorate:sanitizePlainText(governorate,100), area:sanitizePlainText(area,120), shippingAmount:quote.amount, paymentMethod:pay, paymentStatus:'pending', couponCode:coupon.code, discountAmount:coupon.discount, items:orderItems, subtotal, total, stockReservationStatus:'none', statusHistory:[{status:'pending',at:new Date(),note:'تم استلام الطلب من الموقع — في انتظار إنشاء فاتورة البيع من Technology POS'}] });
    await order.save();
    if (order.visitorId) {
      await Visitor.updateOne({ visitorId: order.visitorId }, { $set: { knownCustomerName: safeName, knownCustomerPhone: safePhone, lastOrderNumber: order.orderNumber }, $inc: { ordersCount: 1 } }).catch(() => null);
      await AbandonedCart.updateMany({ visitorId: order.visitorId, status: 'active' }, { $set: { status: 'recovered', recoveredOrderNumber: order.orderNumber, lastSeenAt: new Date() } }).catch(() => null);
      const session = order.sessionId ? await VisitorSession.findOne({ sessionId: order.sessionId }).lean().catch(() => null) : null;
      await VisitorEvent.create({ visitorId: order.visitorId, sessionId: order.sessionId, type: 'order_submitted', source: session?.source || 'Direct', medium: session?.medium || '', campaign: session?.utmCampaign || '', path: '/checkout', orderNumber: order.orderNumber, value: total }).catch(() => null);
    }
    let doc=await Analytics.findOne({key:'main'}); if(!doc) doc=new Analytics({key:'main'}); const wOrders={...(doc.whatsapp_orders||{})};
    for(const item of orderItems){const idStr=String(item.productId);if(!wOrders[idStr])wOrders[idStr]={count:0,title:item.title};wOrders[idStr].count+=(item.quantity||1);wOrders[idStr].lastDate=new Date().toISOString();}
    doc.whatsapp_orders=wOrders;doc.markModified('whatsapp_orders');await doc.save();
    res.json({success:true,message:'تم استلام طلبك وسيتم تأكيده بعد إنشاء الفاتورة من المتجر',orderId:order.orderNumber,orderNumber:order.orderNumber,subtotal,discountAmount:coupon.discount,shippingAmount:quote.amount,total,paymentMethod:pay,deliveryMethod:method});
  } catch(err){
    if (err?.code===11000 && req.body?.checkoutToken) { const existing=await Order.findOne({checkoutToken:sanitizePlainText(req.body.checkoutToken,160)}).lean().catch(()=>null); if(existing)return res.json({success:true,idempotent:true,orderId:existing.orderNumber,orderNumber:existing.orderNumber,total:existing.total,subtotal:existing.subtotal,shippingAmount:existing.shippingAmount,discountAmount:existing.discountAmount,paymentMethod:existing.paymentMethod,deliveryMethod:existing.deliveryMethod}); }
    console.error('Error submitting order:',err);res.status(err.statusCode||500).json({success:false,message:safeMsg(err,'خطأ أثناء تقديم الطلب')});
  }
});

// Recompute a cart subtotal from the catalogue, so a quote reflects the live offer price
// instead of whatever the browser sent.
async function quoteSubtotalFromItems(items){
  let sum=0;
  for(const item of (Array.isArray(items)?items.slice(0,100):[])){
    if(!item||typeof item!=='object')continue;
    let product=null;
    if(typeof item.productId==='string'&&/^[a-f0-9]{24}$/i.test(item.productId)) product=await Product.findById(item.productId).lean().catch(()=>null);
    else if(item.sku) product=await Product.findOne({sku:String(item.sku).slice(0,200)}).lean().catch(()=>null);
    if(!product||product.isHidden)continue;
    let price=effectivePrice(product);
    if(item.variant&&Array.isArray(product.variants)&&product.variants.length){
      const wanted=typeof item.variant==='object'?String(item.variant.value||''):String(item.variant||'');
      const variant=product.variants.find(v=>String(v.value)===wanted||String(v.sku)===wanted);
      if(variant&&Number.isFinite(Number(variant.price)))price=Number(variant.price);
    }
    const qty=Math.min(99,Math.max(0,Number(item.quantity)||0));
    sum+=price*qty;
  }
  return Math.round(sum*100)/100;
}

app.post('/api/checkout/quote', publicWriteLimiter, async (req,res)=>{
  try{await ensureDBConnection();const settings=await getOrCreateSettings();let subtotal=Math.max(0,Number(req.body?.subtotal)||0);
    if(Array.isArray(req.body?.items)&&req.body.items.length){const priced=await quoteSubtotalFromItems(req.body.items);if(priced>0)subtotal=priced;}const quote=await getShippingQuote(settings,req.body?.deliveryMethod==='shipping'?'shipping':'pickup',req.body?.governorate||'',subtotal);const coupon=await validateCouponCode(req.body?.couponCode||'',subtotal);res.json({shippingAmount:quote.amount,discountAmount:coupon.discount,total:Math.max(0,Math.round((subtotal-coupon.discount+quote.amount)*100)/100),eta:quote.zone?.eta||'',couponCode:coupon.code});}catch(err){res.status(err.statusCode||400).json({message:safeMsg(err,'تعذر حساب الشحن')});}
});
app.post('/api/coupons/validate', publicWriteLimiter, async (req,res)=>{try{await ensureDBConnection();const r=await validateCouponCode(req.body?.code,Math.max(0,Number(req.body?.subtotal)||0));res.json({valid:true,code:r.code,discountAmount:r.discount});}catch(err){res.status(err.statusCode||400).json({valid:false,message:safeMsg(err,'كود الخصم غير صالح')});}});

// M5: tracking endpoints are guessable targets (order number + phone), so they get a strict shared limit
// (10 / 10 min / IP) and a growing delay after repeated misses.
const trackLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 10, keyPrefix: 'track' });
async function trackMissDelay(req) {
  try { if (await rateLimitPeek(`track-miss:${getClientIp(req)}`) >= 3) await new Promise(r => setTimeout(r, 1500)); } catch (_) {}
}
async function trackMiss(req) { try { await rateLimitHit(`track-miss:${getClientIp(req)}`, 10 * 60 * 1000); } catch (_) {} }
app.get('/api/orders/track', trackLimiter, async (req,res)=>{
  try{await ensureDBConnection();const orderNumber=sanitizePlainText(req.query.orderNumber,80);const phone=normalizePhoneNumber(req.query.phone);if(!orderNumber||!phone)return res.status(400).json({message:'رقم الطلب ورقم الهاتف مطلوبان'});await trackMissDelay(req);const order=await Order.findOne({orderNumber,customerPhone:phone}).lean();if(!order){await trackMiss(req);return res.status(404).json({message:'لم يتم العثور على الطلب بهذه البيانات'});}res.json({orderNumber:order.orderNumber,status:order.status,createdAt:order.createdAt,total:order.total,shippingAmount:order.shippingAmount,discountAmount:order.discountAmount,deliveryMethod:order.deliveryMethod,paymentMethod:order.paymentMethod,paymentStatus:order.paymentStatus||'pending',posInvoiceId:order.posInvoiceId||'',invoiceCreatedAt:order.invoiceCreatedAt||null,shippingCarrier:order.shippingCarrier||'',trackingNumber:order.trackingNumber||'',trackingUrl:order.trackingUrl||'',estimatedDeliveryAt:order.estimatedDeliveryAt||null,items:(order.items||[]).map(i=>({title:i.title,variant:i.variant,quantity:i.quantity,price:i.price})),statusHistory:(order.statusHistory||[]).map(x=>({status:x.status,at:x.at,note:x.note}))});}catch(err){res.status(500).json({message:'تعذر تتبع الطلب'});}
});

app.get('/api/reviews/:productId', publicWriteLimiter, async (req,res)=>{try{if(!mongoose.isValidObjectId(req.params.productId))return res.json({reviews:[],average:0,count:0});await ensureDBConnection();const reviews=await Review.find({productId:req.params.productId,$or:[{status:'published'},{status:{$exists:false},approved:true}]}).sort({createdAt:-1}).limit(50).lean();const clean=reviews.map(r=>({_id:r._id,name:r.name,rating:r.rating,verifiedPurchase:Boolean(r.verifiedPurchase),createdAt:r.createdAt,comment:r.publishedComment||r.comment||r.originalComment||'',storeReply:r.storeReply||''}));const avg=clean.length?clean.reduce((a,r)=>a+Number(r.rating||0),0)/clean.length:0;res.json({reviews:clean,average:Math.round(avg*10)/10,count:clean.length});}catch(err){res.status(500).json({message:'تعذر تحميل التقييمات'});}});
app.post('/api/reviews', publicWriteLimiter, async (req,res)=>{try{await ensureDBConnection();const productId=String(req.body?.productId||'');const product=await Product.findById(productId).select('_id');if(!product)return res.status(404).json({message:'المنتج غير موجود'});const name=sanitizePlainText(req.body?.name,80);const rating=Math.max(1,Math.min(5,Number(req.body?.rating)||0));const comment=sanitizePlainText(req.body?.comment,800);if(!name||!rating)return res.status(400).json({message:'الاسم والتقييم مطلوبان'});let verifiedPurchase=false,verifiedOrderNumber='';const orderNumber=sanitizePlainText(req.body?.orderNumber,80),phone=normalizePhoneNumber(req.body?.phone);if(orderNumber&&phone){const order=await Order.findOne({orderNumber,customerPhone:phone,posInvoiceId:{$exists:true,$nin:['',null]},status:{$ne:'cancelled'},'items.productId':productId}).select('orderNumber').lean();if(order){verifiedPurchase=true;verifiedOrderNumber=order.orderNumber;}}await Review.create({productId,name,rating,comment,originalComment:comment,publishedComment:comment,status:'pending',approved:false,verifiedPurchase,verifiedOrderNumber});res.status(201).json({success:true,verifiedPurchase,message:verifiedPurchase?'تم استلام تقييمك كمشتري موثّق وسيظهر بعد المراجعة':'تم استلام تقييمك وسيظهر بعد مراجعته من إدارة المتجر'});}catch(err){res.status(500).json({message:'تعذر إرسال التقييم'});}});



// Customers only receive the published catalogue. Admin edits require manage_settings.
app.get('/api/maintenance/catalog', async (req, res) => {
  try { await ensureDBConnection(); res.set('Cache-Control','no-store').json(await getMaintenanceCatalog()); }
  catch (err) { res.status(503).json({ message: 'كتالوج الخدمات غير متاح مؤقتًا' }); }
});
app.get('/api/admin/maintenance/catalog', requireAdminAuth, requirePermission('manage_settings'), async (req, res) => {
  try { await ensureDBConnection(); res.set('Cache-Control','no-store').json(await getMaintenanceCatalog()); }
  catch (_) { res.status(503).json({ message: 'تعذر تحميل إعدادات مركز الصيانة' }); }
});
app.put('/api/admin/maintenance/catalog', requireAdminAuth, requirePermission('manage_settings'), async (req, res) => {
  try {
    const clean = normalizeMaintenanceCatalog(req.body);
    await ensureDBConnection();
    await MaintenanceCatalog.findOneAndUpdate({ key: 'main' }, { $set: clean },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true });
    await logActivity('تحديث كتالوج الصيانة', `تحديث ${clean.categories.length} أقسام و${clean.services.length} خدمات`, req.adminUser.username);
    res.set('Cache-Control','no-store').json({ success: true, catalog: clean });
  } catch (err) { res.status(err.statusCode || 500).json({ message: safeMsg(err, 'تعذر حفظ إعدادات الصيانة') }); }
});

// Service center. Public endpoints disclose only ticket status when BOTH code and phone match.
app.post('/api/maintenance/requests', maintenanceLimiter, async (req, res) => {
  try {
    await ensureDBConnection();
    const data = req.body || {};
    // Invisible honeypot for simple spam bots.
    if (String(data.website || '').trim()) return res.status(400).json({ message: 'تعذر إرسال الطلب' });
    const customerName = sanitizePlainText(data.customerName, 80);
    const customerPhone = normalizePhoneNumber(data.customerPhone);
    const serviceType = sanitizePlainText(data.serviceType, 30);
    const serviceId = sanitizePlainText(data.serviceId, 40);
    const device = sanitizePlainText(data.device, 120);
    let problem = sanitizePlainText(data.problem, 1200);
    const area = sanitizePlainText(data.area, 120);
    const preferredContact = data.preferredContact === 'phone' ? 'phone' : 'whatsapp';
    const catalog = await getMaintenanceCatalog();
    const selectedCategory = catalog.categories.find(c => c.id === serviceType && c.enabled);
    const selectedService = catalog.services.find(x => x.id === serviceId && x.enabled && x.categoryId === serviceType);
    if (customerName.length < 2 || !/^[0-9]{10,15}$/.test(customerPhone) || !selectedCategory ||
        (serviceId && !selectedService) || (!selectedService && problem.length < 10)) {
      return res.status(400).json({ message: 'راجع بيانات التواصل، والقسم، والخدمة، أو اكتب وصفًا للمشكلة (10 حروف على الأقل).' });
    }
    if (selectedService && problem.length < 10) problem = `طلب خدمة: ${selectedService.title}`;
    const ticketNumber = `SRV-${new Date().toISOString().slice(2,10).replace(/-/g,'')}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
    const ticket = await MaintenanceRequest.create({
      ticketNumber, customerName, customerPhone, serviceType, serviceId: selectedService?.id || '',
      serviceTitle: selectedService?.title || '', priceAtRequest: selectedService ? maintenancePriceLabel(selectedService) : '',
      device, problem, area, preferredContact,
      statusHistory: [{ status: 'new', at: new Date() }]
    });
    res.set('Cache-Control', 'no-store').status(201).json({ success: true, ticketNumber: ticket.ticketNumber, status: ticket.status, message: 'تم تسجيل طلب الصيانة. سيتواصل معك الفريق لتأكيد التفاصيل والتكلفة بعد التقييم.' });
  } catch (err) {
    console.error('Maintenance request error:', err.message);
    res.status(500).json({ message: 'تعذر تسجيل طلب الصيانة حاليًا. حاول مرة أخرى.' });
  }
});
app.post('/api/maintenance/track', trackLimiter, async (req, res) => {
  try {
    const ticketNumber = String(req.body?.ticket || '').trim().toUpperCase();
    const customerPhone = normalizePhoneNumber(req.body?.phone);
    if (!/^SRV-[0-9]{6}-[A-F0-9]{10}$/.test(ticketNumber) || !/^[0-9]{10,15}$/.test(customerPhone))
      return res.status(400).json({ message: 'أدخل رقم متابعة صحيحًا ورقم الهاتف المسجل' });
    await ensureDBConnection();
    const ticket = await MaintenanceRequest.findOne({ ticketNumber, customerPhone }).select('ticketNumber serviceType serviceTitle status statusHistory createdAt updatedAt').lean();
    if (!ticket) { await trackMiss(req); return res.status(404).json({ message: 'لم يتم العثور على طلب بهذه البيانات' }); }
    res.set('Cache-Control', 'no-store').json({ ticketNumber: ticket.ticketNumber, serviceType: ticket.serviceType, serviceTitle: ticket.serviceTitle, status: ticket.status, createdAt: ticket.createdAt, updatedAt: ticket.updatedAt, statusHistory: (ticket.statusHistory || []).map(x => ({ status: x.status, at: x.at })) });
  } catch (err) {
    res.status(500).json({ message: 'تعذر جلب حالة الطلب' });
  }
});
app.get('/api/admin/maintenance/summary', requireAdminAuth, requirePermission('manage_orders'), async (req, res) => {
  try {
    await ensureDBConnection();
    const [openCount, newCount, completedCount] = await Promise.all([
      MaintenanceRequest.countDocuments({ status: { $in: ['new', 'contacted', 'inspecting', 'waiting_parts', 'repairing'] } }),
      MaintenanceRequest.countDocuments({ status: 'new' }),
      MaintenanceRequest.countDocuments({ status: 'completed' })
    ]);
    res.set('Cache-Control', 'no-store').json({ openCount, newCount, completedCount });
  } catch (err) { res.status(500).json({ message: 'تعذر تحميل مؤشرات الصيانة' }); }
});
app.get('/api/admin/maintenance', requireAdminAuth, requirePermission('manage_orders'), async (req, res) => {
  try {
    await ensureDBConnection();
    const status = String(req.query.status || '').trim();
    const search = sanitizePlainText(req.query.search, 80);
    const page = Math.max(1, Math.min(10000, Number.parseInt(req.query.page, 10) || 1));
    const limit = 20;
    const filter = {};
    if (status && SERVICE_STATUSES.includes(status)) filter.status = status;
    if (search) filter.$or = [
      { ticketNumber: { $regex: escapeRegexLiteral(search), $options: 'i' } },
      { customerName: { $regex: escapeRegexLiteral(search), $options: 'i' } },
      { customerPhone: { $regex: escapeRegexLiteral(search), $options: 'i' } },
      { device: { $regex: escapeRegexLiteral(search), $options: 'i' } },
      { serviceTitle: { $regex: escapeRegexLiteral(search), $options: 'i' } }
    ];
    const [items, total, openCount] = await Promise.all([
      MaintenanceRequest.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      MaintenanceRequest.countDocuments(filter),
      MaintenanceRequest.countDocuments({ status: { $in: ['new', 'contacted', 'inspecting', 'waiting_parts', 'repairing'] } })
    ]);
    res.set('Cache-Control', 'no-store').json({ items, total, openCount, page, pages: Math.max(1, Math.ceil(total / limit)) });
  } catch (err) {
    res.status(500).json({ message: 'تعذر تحميل طلبات الصيانة' });
  }
});
app.put('/api/admin/maintenance/:id', requireAdminAuth, requirePermission('manage_orders'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'رقم طلب غير صالح' });
    const status = String(req.body?.status || '').trim();
    if (!SERVICE_STATUSES.includes(status)) return res.status(400).json({ message: 'حالة الصيانة غير صالحة' });
    await ensureDBConnection();
    const ticket = await MaintenanceRequest.findById(req.params.id);
    if (!ticket) return res.status(404).json({ message: 'طلب الصيانة غير موجود' });
    if (ticket.status !== status) {
      ticket.status = status;
      ticket.statusHistory.push({ status, at: new Date() });
    }
    if (req.body?.internalNote !== undefined) ticket.internalNote = sanitizePlainText(req.body.internalNote, 1200);
    await ticket.save();
    await logActivity('تحديث طلب صيانة', `${ticket.ticketNumber} => ${status}`, req.adminUser.username);
    res.set('Cache-Control', 'no-store').json({ success: true, ticket });
  } catch (err) {
    res.status(500).json({ message: 'تعذر تحديث طلب الصيانة' });
  }
});

app.post('/api/stock-notify', publicWriteLimiter, async (req,res)=>{try{await ensureDBConnection();const notifyPid=typeof req.body?.productId==='string'?req.body.productId:'';if(!/^[a-f0-9]{24}$/i.test(notifyPid))return res.status(400).json({message:'منتج غير صالح'});const product=await Product.findById(notifyPid).select('title stockQuantity');if(!product)return res.status(404).json({message:'المنتج غير موجود'});const phone=normalizePhoneNumber(req.body?.phone);if(!phone)return res.status(400).json({message:'رقم الهاتف مطلوب'});const name=sanitizePlainText(req.body?.name,80);await StockNotify.findOneAndUpdate({productId:product._id,phone,status:'waiting'},{$set:{productTitle:product.title,name,createdAt:new Date()}},{upsert:true,new:true});res.json({success:true,message:'تم تسجيل طلب التنبيه عند توفر المنتج'});}catch(err){res.status(500).json({message:'تعذر تسجيل طلب التنبيه'});}});

// V8 admin: coupons, reviews and stock notifications
// ---------------------------------------------------------------------------------------------
// Programs & ready-made websites section (v2.8). Public read API, direct-download redirect, admin CRUD.
// Permissions mirror products: add_product (create), edit_product (edit/reorder/images/hide), delete_product (delete).
// ---------------------------------------------------------------------------------------------
const programSchema = new mongoose.Schema({
  slug: { type: String, required: true, unique: true },
  type: { type: String, enum: ['software', 'website'], default: 'software' },
  name: { type: String, required: true },
  tagline: { type: String, default: '' },
  description: { type: String, default: '' },
  features: { type: [String], default: [] },
  requirements: { type: String, default: '' },
  priceText: { type: String, default: '' },
  trialText: { type: String, default: '' },
  trialCode: { type: String, default: '' },
  trialUsername: { type: String, default: '' },
  trialPassword: { type: String, default: '' },
  price: { type: Number, default: 0 },
  oldPrice: { type: Number, default: 0 },
  offerLabel: { type: String, default: '' },
  offerEndsAt: { type: Date, default: null },
  couponCode: { type: String, default: '' },
  couponPercent: { type: Number, default: 0 },
  couponNote: { type: String, default: '' },
  badges: { type: [String], default: [] },
  downloads: { type: [{ platform: String, url: String, label: { type: String, default: '' } }], default: [] },
  videoUrl: { type: String, default: '' },
  downloadUrl: { type: String, default: '' },
  demoUrl: { type: String, default: '' },
  downloadButtonText: { type: String, default: '' },
  whatsappButtonText: { type: String, default: '' },
  whatsappMessage: { type: String, default: '' },
  videoButtonText: { type: String, default: '' },
  images: { type: [{ url: String, publicId: { type: String, default: '' } }], default: [] },
  hidden: { type: Boolean, default: false },
  order: { type: Number, default: 0 },
  downloadCount: { type: Number, default: 0 }
}, { timestamps: true });
const Program = mongoose.model('Program', programSchema);
const programSeedSchema = new mongoose.Schema({ key: { type: String, unique: true } }, { timestamps: true });
const ProgramSeed = mongoose.model('ProgramSeed', programSeedSchema);

const PROGRAM_SEEDS = [{
  seedKey: 'technology-pos-v1', slug: 'technology-pos', type: 'software', name: 'Technology POS',
  tagline: 'نظام كاشير ومبيعات ومخازن كامل بالعربي، لمحلك من أول فاتورة لحد التقارير.',
  description: 'Technology POS برنامج إدارة مبيعات ومخازن للمحلات والجملة. شاشة كاشير سريعة باللمس، فواتير مبيعات ومشتريات، جرد ومخازن، أسعار جملة وقطاعي، باركود وطباعة ملصقات، وأكتر من 40 تقرير. واجهة عربية حديثة وسهلة، وتقدر تجربه 3 أيام قبل ما تقرر.',
  features: [
    'كاشير سريع باللمس مع مجموعات وبحث بالاسم أو الباركود',
    'فاتورة مبيعات كاملة: خصم، ضريبة، تقسيط، فواتير معلقة وربحية الفاتورة',
    'فواتير مشتريات وعروض أسعار',
    'أسعار متعددة: جملة ونصف جملة وقطاعي',
    'باركود وطباعة ملصقات على طابعات XPrinter و TSC',
    'مخازن وجرد وتسويات وكارت الصنف',
    'مركز تقارير فيه 41 تقرير',
    'لوحة شركاء ورأس مال وأرباح',
    'مستخدمين وصلاحيات',
    'إعدادات: ربط متجر إلكتروني، فروع Cloud، طباعة، قواعد بيانات، أمان'
  ],
  requirements: 'ويندوز',
  trialText: 'نسخة تجريبية 3 أيام على جهاز واحد.',
  trialCode: '', videoUrl: '', downloadUrl: '', demoUrl: '', priceText: '',
  downloadButtonText: 'تحميل النسخة التجريبية',
  whatsappButtonText: 'اطلب كود التفعيل على واتساب',
  videoButtonText: 'شاهد الشرح كامل (27 دقيقة)',
  whatsappMessage: 'مرحبًا، عايز كود تفعيل لبرنامج Technology POS.',
  images: []
}, {
  // Ready-made websites (v2.8.2). Four live sites sold as ready-made stores, each with an offer.
  seedKey: 'website-mama-hanan-v1', slug: 'mama-hanan-kitchen', type: 'website', name: 'مطبخ ماما حنان',
  tagline: 'موقع أكل بيتي كامل بالعربي: منيو وأسعار وطلب على واتساب، جاهز باسمك.',
  description: 'موقع جاهز لمطبخ أكل بيتي مبني بالعربي من الأول. منيو مقسّم بأقسام وفلتر وبحث، أحجام وأسعار (فرد / نصف كيلو / كيلو / صينية)، سلة طلب بإجمالي مبدئي، والطلب بيتسجل على الكلاود وبعدها بيفتح واتساب برسالة جاهزة فيها الأصناف والإجمالي. معاه معرض صور للوجبات والعزومات، آراء عملاء بتظهر بعد مراجعة الإدارة، ولوحة إدارة للأصناف والأسعار والطلبات. التصميم دافئ بطابع البيت المصري وسريع على الموبايل. بيتسلّم بالكود والاستضافة وربط الدومين، وبيتظبط باسم مطبخك وصورك وأسعارك.',
  features: [
    'منيو بأقسام وفلتر وبحث فوري',
    'أحجام وأسعار: فرد، نصف كيلو، كيلو، صينية',
    'سلة طلب بإجمالي مبدئي وتأكيد بيانات العميل',
    'الطلب يتسجل على الكلاود وبيفتح واتساب برسالة جاهزة',
    'معرض صور للوجبات وطلبات العزومات',
    'آراء عملاء بتظهر بعد مراجعة الإدارة',
    'لوحة إدارة للأصناف والأسعار والطلبات',
    'تصميم موبايل أول وسرعة تحميل عالية',
    'استضافة على Vercel وربط الدومين مشمولين',
    'الاسم والصور والألوان بتتغير باسم مطبخك قبل التسليم'
  ],
  requirements: 'متصفح حديث على الموبايل أو الكمبيوتر. مفيش اشتراك شهري: الاستضافة على Vercel مجانية، والدومين .com بحوالي 600 جنيه في السنة (مش شامل).',
  priceText: '', trialText: '', trialCode: '', trialUsername: '', trialPassword: '', videoUrl: '', downloadUrl: '',
  price: 12000, oldPrice: 16000, offerLabel: 'عرض الافتتاح', offerEndsAt: new Date('2026-12-31T23:59:59+02:00'),
  couponCode: 'MAMA10', couponPercent: 10, couponNote: 'خصم 10% إضافي على سعر الموقع لحد نهاية العرض.',
  badges: ['تسليم في 3 أيام', 'دعم شهر مجاني', 'الكود كامل معاك'],
  demoUrl: 'https://mama-hanan-kitchen.vercel.app/',
  downloadButtonText: '', whatsappButtonText: 'اطلب الموقع على واتساب', videoButtonText: '',
  whatsappMessage: 'مرحبًا، عايز موقع زي مطبخ ماما حنان لمطبخي.',
  images: []
}, {
  seedKey: 'website-technology-store-v1', slug: 'technology-store', type: 'website', name: 'TECHNOLOGY — متجر تكنولوجيا كامل',
  tagline: 'متجر إلكتروني كامل بالعربي: منتجات، عروض، ومركز صيانة بطلب أونلاين.',
  description: 'ده المتجر بتاعنا نفسه، ومعروض كنموذج حي على اللي بنعمله: كتالوج منتجات بأقسام وفلتر وبحث، صفحة منتج بصور ومواصفات وسعر، عروض وخصومات بنسبة، مركز صيانة بيستقبل طلب أونلاين وبيتابع حالته، سلة وطلب على واتساب، لوحة إدارة كاملة للمنتجات والأقسام والطلبات والمستخدمين، وضع فاتح وداكن، وسيو وبيانات منظمة وسرعة تحميل عالية. مناسب لأي محل إلكترونيات أو موبايلات أو أكسسوارات عايز متجر جاهز باسمه.',
  features: [
    'كتالوج منتجات بأقسام وفلتر وبحث',
    'صفحة منتج بصور ومواصفات وسعر وعروض',
    'خصومات وعروض بنسبة على المنتجات',
    'مركز صيانة بطلب أونلاين ومتابعة حالة',
    'سلة وطلب على واتساب',
    'لوحة إدارة كاملة: منتجات، أقسام، طلبات، مستخدمين وصلاحيات',
    'وضع فاتح وداكن',
    'سيو وبيانات منظمة وسرعة تحميل عالية',
    'إشعارات للطلبات على واتساب وتليجرام',
    'استضافة على Vercel وربط الدومين'
  ],
  requirements: 'متصفح حديث. الدومين .com بحوالي 600 جنيه في السنة (مش شامل). رفع المنتجات: أول 100 منتج بـ 1,500 جنيه، وبعد كده 3 جنيه للمنتج.',
  priceText: '', trialText: '', trialCode: '', trialUsername: '', trialPassword: '', videoUrl: '', downloadUrl: '',
  price: 25000, oldPrice: 32000, offerLabel: 'عرض الباقة الكاملة', offerEndsAt: new Date('2026-12-31T23:59:59+02:00'),
  couponCode: 'TECH15', couponPercent: 15, couponNote: 'خصم 15% على باقة المتجر الكاملة لحد نهاية العرض.',
  badges: ['أقوى باقة', 'مركز صيانة مدمج', 'لوحة إدارة كاملة'],
  demoUrl: 'https://technology-new.vercel.app/',
  downloadButtonText: '', whatsappButtonText: 'اطلب متجرك على واتساب', videoButtonText: '',
  whatsappMessage: 'مرحبًا، عايز متجر إلكتروني زي Technology.',
  images: []
}, {
  seedKey: 'website-aura-parfumerie-v1', slug: 'aura-parfumerie', type: 'website', name: 'AURA Parfumerie',
  tagline: 'متجر عطور راقي بإحساس براند عالمي، عربي وإنجليزي.',
  description: 'واجهة عطور فاخرة: هيرو متحرك بصورة عطر كبير، مجموعات (رجالي / نسائي / يونيسكس / عود وشرقي) بفلتر وبحث، صفحة لكل عطر فيها النوتات والهرم العطري ووصف الرائحة، و«ساعدني أختار عطري» لترشيح العطر بالذوق، وسلة وطلب على واتساب، ووضع فاتح وداكن. مناسب لمحل عطور أو براند لسه بيبدأ وعايز شكل يفوق المتاجر التقليدية. بيتسلّم باسم البراند وصوره وأسعاره.',
  features: [
    'هيرو متحرك بإحساس براند عالمي',
    'مجموعات عطور بفلتر وبحث فوري',
    'صفحة عطر بالنوتات والهرم العطري',
    '«ساعدني أختار عطري» لترشيح العطر بالذوق',
    'سلة وطلب على واتساب',
    'وضع فاتح وداكن',
    'تصميم موبايل أول وسرعة تحميل عالية',
    'لوحة إدارة للمنتجات والمجموعات',
    'سيو وبيانات منظمة للمنتجات',
    'استضافة على Vercel وربط الدومين'
  ],
  requirements: 'متصفح حديث. الدومين .com بحوالي 600 جنيه في السنة (مش شامل). رفع أول 50 عطر بصورة ووصف: 1,000 جنيه.',
  priceText: '', trialText: '', trialCode: '', trialUsername: '', trialPassword: '', videoUrl: '', downloadUrl: '',
  price: 15000, oldPrice: 20000, offerLabel: 'عرض البراند', offerEndsAt: new Date('2026-12-31T23:59:59+02:00'),
  couponCode: 'AURA10', couponPercent: 10, couponNote: 'خصم 10% على سعر الموقع لحد نهاية العرض.',
  badges: ['تصميم فاخر', 'تجربة عطر كاملة', 'جاهز في 4 أيام'],
  demoUrl: 'https://aura-parfumerie-omega.vercel.app/',
  downloadButtonText: '', whatsappButtonText: 'اطلب موقعك على واتساب', videoButtonText: '',
  whatsappMessage: 'مرحبًا، عايز موقع عطور زي AURA Parfumerie.',
  images: []
}, {
  seedKey: 'website-danala-parfums-v1', slug: 'danala-parfums', type: 'website', name: 'DANALA PARFUMS',
  tagline: 'موقع براند عطور سينمائي بهوية غامقة وذهبية، مش متجر تقليدي.',
  description: 'موقع براند عطور مختلف: مشهد افتتاحي متحرك، كولكشن THE SIGNATURE COLLECTION بتقسيم له (EMARON) وليها (VELORA)، صفحة لكل عطر بالتفاصيل، قسم النوتات العطرية، «عالم DANALA» وحكاية البراند، وتواصل واتساب واتصال مباشر. الأنيميشن على السكرول والهوية الغامقة الذهبية بيخلوا البراند يبان أكبر من حجمه. مناسب لبراند عطور أو محل عايز حضور مختلف، وبيتظبط باسمك ومنتجاتك.',
  features: [
    'مشهد افتتاحي متحرك بهوية غامقة وذهبية',
    'كولكشن بتقسيم له / لها',
    'صفحة لكل عطر بالتفاصيل والنوتات',
    'حكاية البراند وعالم DANALA',
    'أنيميشن على السكرول',
    'تواصل واتساب واتصال مباشر',
    'تصميم موبايل أول',
    'لوحة إدارة للمنتجات والمحتوى',
    'سيو أساسي وبيانات منظمة',
    'استضافة على Vercel وربط الدومين'
  ],
  requirements: 'متصفح حديث. الدومين .com بحوالي 600 جنيه في السنة (مش شامل). صور العطور بجودة عالية: نصورها أو تبعتلنا الصور.',
  priceText: '', trialText: '', trialCode: '', trialUsername: '', trialPassword: '', videoUrl: '', downloadUrl: '',
  price: 18000, oldPrice: 24000, offerLabel: 'عرض البراند المميز', offerEndsAt: new Date('2026-12-31T23:59:59+02:00'),
  couponCode: 'DANALA10', couponPercent: 10, couponNote: 'خصم 10% على سعر الموقع لحد نهاية العرض.',
  badges: ['تصميم سينمائي', 'هوية بصرية كاملة', 'جاهز في 5 أيام'],
  demoUrl: 'https://danalaparfums.vercel.app/',
  downloadButtonText: '', whatsappButtonText: 'اطلب موقعك على واتساب', videoButtonText: '',
  whatsappMessage: 'مرحبًا، عايز موقع براند عطور زي DANALA PARFUMS.',
  images: []
}];
// v2.9.4: program images are managed only from admin (Cloudinary). The old bundled /assets/programs files are gone,
// so any program still pointing at them gets those dead paths removed once (the program itself is kept).
async function stripBundledProgramImages() {
  const prev = await ProgramSeed.findOneAndUpdate({ key: 'strip-bundled-images-v1' }, { $setOnInsert: { key: 'strip-bundled-images-v1' } }, { upsert: true, new: false });
  if (prev) return;
  await Program.updateMany({ 'images.url': /^\/assets\/programs\// }, { $pull: { images: { url: /^\/assets\/programs\// } } });
}
async function ensureProgramSeeds() {
  await stripBundledProgramImages();
  for (const seed of PROGRAM_SEEDS) {
    const { seedKey, ...doc } = seed;
    // Seeds once ever: deleting the seeded program later does not bring it back.
    const prev = await ProgramSeed.findOneAndUpdate({ key: seedKey }, { $setOnInsert: { key: seedKey } }, { upsert: true, new: false });
    if (!prev) {
      const last = await Program.findOne().sort({ order: -1 }).select('order').lean();
      await Program.create({ ...doc, order: (last ? last.order : 0) + 1 }).catch(e => { if (e.code !== 11000) throw e; });
    }
  }
}
const PROGRAM_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,59}$/;
function programSlugFrom(text) {
  const s = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return PROGRAM_SLUG_RE.test(s) ? s : '';
}
// Only https:// links are accepted (download, demo, video, image). No javascript:, data: or http:.
function cleanHttpsUrl(value, label, { allowLocalAsset = false } = {}) {
  const v = String(value || '').trim();
  if (!v) return '';
  if (allowLocalAsset && /^\/assets\/[A-Za-z0-9_\-./]+$/.test(v) && !v.includes('..')) return v;
  let u; try { u = new URL(v); } catch (_) { u = null; }
  if (!u || u.protocol !== 'https:' || v.length > 1000 || /\s/.test(v))
    throw Object.assign(new Error(`${label}: لازم يكون رابط https:// صحيح`), { statusCode: 400 });
  return u.toString();
}
function youtubeId(url) {
  try {
    const u = new URL(url); const h = u.hostname.replace(/^www\./, '').replace(/^m\./, '');
    let id = '';
    if (h === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (h === 'youtube.com' || h === 'youtube-nocookie.com') id = u.pathname === '/watch' ? (u.searchParams.get('v') || '') : (u.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/) || [])[1] || '';
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : '';
  } catch (_) { return ''; }
}
const PROGRAM_PLATFORMS = { windows: 'تحميل لويندوز', android: 'تحميل للأندرويد', macos: 'تحميل لماك', linux: 'تحميل للينكس', ios: 'تحميل للآيفون', web: 'فتح نسخة الويب' };
function programDownloadList(p) {
  const list = (p.downloads || []).filter(d => d && d.url && PROGRAM_PLATFORMS[d.platform]);
  if (p.downloadUrl && !list.some(d => d.platform === 'windows')) list.unshift({ platform: 'windows', url: p.downloadUrl, label: p.downloadButtonText || '' });
  return list;
}
function normalizeProgramInput(body, { partial = false } = {}) {
  const out = {}; const has = k => !partial || body[k] !== undefined;
  if (has('name')) { out.name = sanitizePlainText(body.name, 100); if (!out.name) throw Object.assign(new Error('اسم البرنامج مطلوب'), { statusCode: 400 }); }
  if (has('type')) out.type = body.type === 'website' ? 'website' : 'software';
  if (has('tagline')) out.tagline = sanitizePlainText(body.tagline, 200);
  if (has('description')) out.description = sanitizePlainText(body.description, 3000);
  if (has('features')) {
    const list = Array.isArray(body.features) ? body.features : String(body.features || '').split('\n');
    out.features = list.map(x => sanitizePlainText(x, 220)).filter(Boolean).slice(0, 30);
  }
  if (has('requirements')) out.requirements = sanitizePlainText(body.requirements, 600);
  if (has('priceText')) out.priceText = sanitizePlainText(body.priceText, 80);
  if (has('trialText')) out.trialText = sanitizePlainText(body.trialText, 300);
  if (has('trialCode')) out.trialCode = sanitizePlainText(body.trialCode, 80);
  if (has('trialUsername')) out.trialUsername = sanitizePlainText(body.trialUsername, 80);
  if (has('trialPassword')) out.trialPassword = sanitizePlainText(body.trialPassword, 80);
  if (has('couponCode')) { out.couponCode = sanitizePlainText(body.couponCode, 30).replace(/\s+/g, '').toUpperCase(); }
  if (has('couponNote')) out.couponNote = sanitizePlainText(body.couponNote, 120);
  if (has('couponPercent')) { const n = Number(String(body.couponPercent ?? '').trim() || 0); if (!Number.isFinite(n) || n < 0 || n > 100) throw Object.assign(new Error('نسبة كود الخصم من 0 إلى 100'), { statusCode: 400 }); out.couponPercent = Math.round(n * 100) / 100; }
  if (has('badges')) { const list = Array.isArray(body.badges) ? body.badges : String(body.badges || '').split('\n'); out.badges = list.map(x => sanitizePlainText(x, 60)).filter(Boolean).slice(0, 8); }
  if (has('offerEndsAt')) {
    const v = String(body.offerEndsAt ?? '').trim();
    if (!v) out.offerEndsAt = null; else { const d = new Date(v); if (isNaN(d.getTime())) throw Object.assign(new Error('تاريخ نهاية العرض غير صحيح'), { statusCode: 400 }); out.offerEndsAt = d; }
  }
  if (has('downloads') && Array.isArray(body.downloads)) {
    const seen = new Set();
    out.downloads = body.downloads.slice(0, 8).map(d => ({ platform: String(d && d.platform || '').toLowerCase(), url: cleanHttpsUrl(d && d.url, 'رابط التحميل'), label: sanitizePlainText(d && d.label, 60) }))
      .filter(d => d.url && PROGRAM_PLATFORMS[d.platform] && !seen.has(d.platform) && seen.add(d.platform));
  }
  if (has('offerLabel')) out.offerLabel = sanitizePlainText(body.offerLabel, 40);
  for (const k of ['price', 'oldPrice']) if (has(k)) {
    const raw = String(body[k] ?? '').replace(/,/g, '').trim();
    const n = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 100000000) throw Object.assign(new Error(k === 'price' ? 'السعر لازم يكون رقم صحيح' : 'السعر القديم لازم يكون رقم صحيح'), { statusCode: 400 });
    out[k] = Math.round(n * 100) / 100;
  }
  if ((out.oldPrice || 0) > 0 && out.price !== undefined && out.price > 0 && out.oldPrice <= out.price) throw Object.assign(new Error('السعر القديم لازم يكون أكبر من السعر الجديد'), { statusCode: 400 });
  if (has('downloadButtonText')) out.downloadButtonText = sanitizePlainText(body.downloadButtonText, 60);
  if (has('whatsappButtonText')) out.whatsappButtonText = sanitizePlainText(body.whatsappButtonText, 60);
  if (has('videoButtonText')) out.videoButtonText = sanitizePlainText(body.videoButtonText, 60);
  if (has('whatsappMessage')) out.whatsappMessage = sanitizePlainText(body.whatsappMessage, 400);
  if (has('downloadUrl')) out.downloadUrl = cleanHttpsUrl(body.downloadUrl, 'رابط التحميل');
  if (has('demoUrl')) out.demoUrl = cleanHttpsUrl(body.demoUrl, 'رابط المعاينة');
  if (has('videoUrl')) {
    const v = String(body.videoUrl || '').trim();
    if (v) { cleanHttpsUrl(v, 'رابط الفيديو'); if (!youtubeId(v)) throw Object.assign(new Error('رابط الفيديو لازم يكون رابط يوتيوب صحيح'), { statusCode: 400 }); }
    out.videoUrl = v;
  }
  if (has('images') && Array.isArray(body.images)) {
    out.images = body.images.slice(0, 20).map(i => ({ url: cleanHttpsUrl(i && i.url, 'رابط الصورة', { allowLocalAsset: true }), publicId: sanitizePlainText(i && i.publicId, 200) })).filter(i => i.url);
  }
  if (body.hidden !== undefined) out.hidden = body.hidden === true || body.hidden === 'true';
  if (body.slug !== undefined && String(body.slug).trim()) {
    const s = String(body.slug).trim().toLowerCase();
    if (!PROGRAM_SLUG_RE.test(s)) throw Object.assign(new Error('الرابط المختصر: حروف إنجليزية صغيرة وأرقام وشرطة فقط'), { statusCode: 400 });
    out.slug = s;
  }
  return out;
}
async function programWhatsAppNumber() {
  try { const s = await Settings.findOne().select('whatsappNumber').maxTimeMS(3000).lean(); const n = String(s?.whatsappNumber || '').replace(/\D/g, ''); if (n.length >= 10) return n; } catch (_) {}
  return '201515664919';
}
function publicProgram(p, wa) {
  const offerOn = !p.offerEndsAt || new Date(p.offerEndsAt).getTime() > Date.now();
  if (!offerOn) p = { ...p, oldPrice: 0, offerLabel: '' };
  return { slug: p.slug, type: p.type, name: p.name, tagline: p.tagline, description: p.description, features: p.features || [],
    requirements: p.requirements, priceText: p.priceText, trialText: p.trialText, trialCode: p.trialCode,
    trialUsername: p.trialUsername || '', trialPassword: p.trialPassword || '',
    price: p.price || 0, oldPrice: (p.oldPrice > p.price && p.price > 0) ? p.oldPrice : 0, offerLabel: p.offerLabel || '',
    discountPercent: (p.oldPrice > p.price && p.price > 0) ? Math.round((1 - p.price / p.oldPrice) * 100) : 0,
    videoId: youtubeId(p.videoUrl), videoUrl: youtubeId(p.videoUrl) ? p.videoUrl : '',
    hasDownload: programDownloadList(p).length > 0,
    downloads: programDownloadList(p).map(d => ({ platform: d.platform, label: d.label || PROGRAM_PLATFORMS[d.platform] })),
    badges: p.badges || [], offerEndsAt: offerOn ? p.offerEndsAt : null,
    couponCode: offerOn ? (p.couponCode || '') : '', couponPercent: offerOn && p.couponCode ? (p.couponPercent || 0) : 0, couponNote: offerOn && p.couponCode ? (p.couponNote || '') : '', demoUrl: p.demoUrl || '',
    downloadButtonText: p.downloadButtonText || 'تحميل', whatsappButtonText: p.whatsappButtonText || 'اطلب على واتساب',
    videoButtonText: p.videoButtonText || 'شاهد الفيديو',
    whatsappUrl: `https://wa.me/${wa}?text=${encodeURIComponent((p.whatsappMessage || `مرحبًا، عايز أستفسر عن ${p.name}`) + (offerOn && p.couponCode ? ` (كود الخصم: ${p.couponCode})` : ''))}`,
    images: (p.images || []).map(i => i.url) };
}
// Page routes served by Express (same mechanism as /products), so Vercel does not depend on static-file routing for these URLs.
function sendProgramPage(file) {
  return (req, res) => {
    try {
      const html = fs.readFileSync(path.join(__dirname, '..', file), 'utf-8');
      res.set('Cache-Control', 'public, max-age=0, must-revalidate').type('html').send(html);
    } catch (err) { console.error('[programs-page]', err); res.status(500).type('text/plain; charset=utf-8').send('تعذر تحميل الصفحة'); }
  };
}
app.get(/^\/programs\/?$/i, sendProgramPage('programs.html'));
app.get(/^\/programs\/[^/]+\/?$/i, async (req, res) => {
  try {
    let html = fs.readFileSync(path.join(__dirname, '..', 'program.html'), 'utf-8');
    let slug = '';
    try { slug = decodeURIComponent(req.path.split('/')[2] || '').toLowerCase(); } catch (_) {}
    if (PROGRAM_SLUG_RE.test(slug)) {
      try {
        await ensureDBConnection();
        const p = await Program.findOne({ slug, hidden: { $ne: true } }).select('slug name tagline description images').lean();
        if (p) {
          const base = 'https://' + req.get('host');
          const url = `${base}/programs/${encodeURIComponent(p.slug)}`;
          const title = escapeHtmlAttr(`${p.name} | Technology Store`);
          const desc = escapeHtmlAttr(String(p.tagline || p.description || p.name).slice(0, 160));
          let img = (p.images && p.images[0] && p.images[0].url) || '/main-banner.webp';
          if (img.startsWith('/')) img = base + img;
          const meta = `  <meta property="og:title" content="${title}">\n  <meta property="og:description" content="${desc}">\n  <meta property="og:type" content="website">\n  <meta property="og:url" content="${escapeHtmlAttr(url)}">\n  <meta property="og:image" content="${escapeHtmlAttr(img)}">\n  <meta name="twitter:card" content="summary_large_image">\n  <link rel="canonical" href="${escapeHtmlAttr(url)}">`;
          html = html.replace(/<meta property="og:title"[^>]*>\s*<meta property="og:description"[^>]*>\s*<link rel="canonical"[^>]*>/, () => meta)
                     .replace(/<title>.*?<\/title>/s, () => `<title>${title}</title>`);
        }
      } catch (e) { console.error('[program-og]', e && e.message); }
    }
    res.set('Cache-Control', 'public, max-age=0, must-revalidate').type('html').send(html);
  } catch (err) { console.error('[programs-page]', err); res.status(500).type('text/plain; charset=utf-8').send('تعذر تحميل الصفحة'); }
});
const programDownloadLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 60, keyPrefix: 'program-download' });
app.get('/api/programs', async (req, res) => {
  try {
    await ensureDBConnection(); await ensureProgramSeeds();
    const q = { hidden: { $ne: true } };
    if (req.query.type === 'software' || req.query.type === 'website') q.type = req.query.type;
    const [list, wa] = await Promise.all([Program.find(q).sort({ order: 1, createdAt: 1 }).lean(), programWhatsAppNumber()]);
    res.set('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=300').json({ programs: list.map(p => publicProgram(p, wa)) });
  } catch (err) { console.error('[route-error]', err); res.status(503).json({ message: 'قسم البرامج غير متاح مؤقتًا' }); }
});
app.get('/api/programs/:slug', async (req, res) => {
  try {
    await ensureDBConnection(); await ensureProgramSeeds();
    const slug = String(req.params.slug || '').toLowerCase();
    const p = PROGRAM_SLUG_RE.test(slug) ? await Program.findOne({ slug, hidden: { $ne: true } }).lean() : null;
    if (!p) return res.status(404).json({ message: 'البرنامج غير موجود' });
    res.set('Cache-Control', 'no-store').json(publicProgram(p, await programWhatsAppNumber()));
  } catch (err) { console.error('[route-error]', err); res.status(503).json({ message: 'قسم البرامج غير متاح مؤقتًا' }); }
});
// Direct download: 302 straight to the admin-provided file URL, so the browser starts the download immediately.
app.get('/api/programs/:slug/download', programDownloadLimiter, async (req, res) => {
  try {
    await ensureDBConnection();
    const slug = String(req.params.slug || '').toLowerCase();
    const p = PROGRAM_SLUG_RE.test(slug) ? await Program.findOne({ slug, hidden: { $ne: true } }).select('downloadUrl downloads').lean() : null;
    const list = p ? programDownloadList(p) : [];
    const want = String(req.query.p || '').toLowerCase();
    const pick = list.find(d => d.platform === want) || (want ? null : (list.find(d => d.platform === 'windows') || list[0]));
    if (!pick) return res.status(404).type('text/plain; charset=utf-8').send('رابط التحميل غير متاح حاليًا');
    await Program.updateOne({ slug }, { $inc: { downloadCount: 1 } });
    res.set('Cache-Control', 'no-store').redirect(302, pick.url);
  } catch (err) { res.status(503).type('text/plain; charset=utf-8').send('التحميل غير متاح مؤقتًا'); }
});
const programReadPerm = requireAnyPermission('add_product', 'edit_product', 'delete_product');
app.get('/api/admin/programs', requireAdminAuth, programReadPerm, async (req, res) => {
  try { await ensureDBConnection(); await ensureProgramSeeds(); res.set('Cache-Control', 'no-store').json(await Program.find().sort({ order: 1, createdAt: 1 }).lean()); }
  catch (err) { res.status(500).json({ message: 'تعذر تحميل البرامج' }); }
});

// v2.9.4: create/edit accept multipart like products: JSON in field "data" + new image files in "images".
// data.images is the final ordered list: existing images ({url}) and new ones ({newIndex}) so delete/reorder/add all apply on Save.
function readProgramPayload(req) {
  let body = req.body || {};
  if (typeof body.data === 'string') { try { body = JSON.parse(body.data); } catch (_) { throw Object.assign(new Error('بيانات البرنامج غير صالحة'), { statusCode: 400 }); } }
  return body;
}
async function buildProgramImages(body, req, existing) {
  const raw = Array.isArray(body.images) ? body.images.slice(0, 20) : null;
  const files = req.files && req.files.images ? validateImageFiles(req.files.images) : [];
  if (raw === null && !files.length) return null;
  const known = new Map((existing || []).map(i => [i.url, i]));
  const out = []; const used = new Set();
  for (const it of raw || (existing || []).map(i => ({ url: i.url }))) {
    if (it && Number.isInteger(it.newIndex) && files[it.newIndex] && !used.has(it.newIndex)) {
      used.add(it.newIndex);
      const f = files[it.newIndex];
      const r = await cloudinary.uploader.upload(f.tempFilePath, { folder: 'technology_store/programs', format: 'webp', quality: 'auto:good', transformation: [{ width: 1920, height: 1920, crop: 'limit' }] });
      out.push({ url: r.secure_url, publicId: r.public_id });
    } else if (it && it.url) {
      if (known.has(it.url)) out.push({ url: it.url, publicId: known.get(it.url).publicId || '' });
      else out.push({ url: cleanHttpsUrl(it.url, 'رابط الصورة'), publicId: '' });
    }
  }
  files.forEach((f, i) => { if (!used.has(i)) out.push(null); });
  if (out.length > 20) throw Object.assign(new Error('الحد الأقصى 20 صورة'), { statusCode: 400 });
  return out.filter(Boolean);
}
app.post('/api/admin/programs', requireAdminAuth, requirePermission('add_product'), async (req, res) => {
  try {
    await ensureDBConnection();
    const payload = readProgramPayload(req);
    const data = normalizeProgramInput({ ...payload, images: undefined });
    const imgs = await buildProgramImages(payload, req, []);
    if (imgs) data.images = imgs;
    let slug = data.slug || programSlugFrom(data.name) || 'program-' + crypto.randomBytes(3).toString('hex');
    if (!data.slug && await Program.exists({ slug })) slug += '-' + crypto.randomBytes(2).toString('hex');
    const last = await Program.findOne().sort({ order: -1 }).select('order').lean();
    const doc = await Program.create({ ...data, slug, order: (last ? last.order : 0) + 1 });
    await logActivity('إضافة برنامج', `تم إضافة ${doc.name}`, req.adminUser.username);
    res.status(201).json(doc);
  } catch (err) { res.status(err.statusCode || 400).json({ message: err.code === 11000 ? 'الرابط المختصر مستخدم بالفعل' : safeMsg(err, 'بيانات البرنامج غير صالحة') }); }
});
app.put('/api/admin/programs/reorder', requireAdminAuth, requirePermission('edit_product'), async (req, res) => {
  try {
    await ensureDBConnection();
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).filter(id => mongoose.isValidObjectId(id)).slice(0, 500) : [];
    if (!ids.length) return res.status(400).json({ message: 'ترتيب غير صالح' });
    await Program.bulkWrite(ids.map((id, i) => ({ updateOne: { filter: { _id: id }, update: { $set: { order: i + 1 } } } })));
    res.json({ success: true });
  } catch (err) { res.status(500).json({ message: 'تعذر حفظ الترتيب' }); }
});
app.put('/api/admin/programs/:id', requireAdminAuth, requirePermission('edit_product'), async (req, res) => {
  try {
    await ensureDBConnection();
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'البرنامج غير موجود' });
    const payload = readProgramPayload(req);
    const update = normalizeProgramInput({ ...payload, images: undefined }, { partial: true });
    const before = await Program.findById(req.params.id).select('images').lean();
    if (!before) return res.status(404).json({ message: 'البرنامج غير موجود' });
    const imgs = await buildProgramImages(payload, req, before.images || []);
    if (imgs) update.images = imgs;
    const doc = await Program.findByIdAndUpdate(req.params.id, { $set: update }, { new: true, runValidators: true });
    if (!doc) return res.status(404).json({ message: 'البرنامج غير موجود' });
    if (imgs) { const keep = new Set(imgs.map(i => i.publicId).filter(Boolean)); for (const i of before.images || []) if (i.publicId && !keep.has(i.publicId)) { try { await cloudinary.uploader.destroy(i.publicId); } catch (_) {} } }
    await logActivity('تعديل برنامج', `تم تعديل ${doc.name}`, req.adminUser.username);
    res.json(doc);
  } catch (err) { res.status(err.statusCode || 400).json({ message: err.code === 11000 ? 'الرابط المختصر مستخدم بالفعل' : safeMsg(err, 'بيانات البرنامج غير صالحة') }); }
});
app.post('/api/admin/programs/:id/images', requireAdminAuth, requirePermission('edit_product'), async (req, res) => {
  try {
    await ensureDBConnection();
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'البرنامج غير موجود' });
    const doc = await Program.findById(req.params.id);
    if (!doc) return res.status(404).json({ message: 'البرنامج غير موجود' });
    if (!req.files || !req.files.images) return res.status(400).json({ message: 'اختار صورة للرفع' });
    const files = validateImageFiles(req.files.images);
    if ((doc.images || []).length + files.length > 20) return res.status(400).json({ message: 'الحد الأقصى 20 صورة' });
    for (const f of files) {
      const r = await cloudinary.uploader.upload(f.tempFilePath, { folder: 'technology_store/programs', format: 'webp', quality: 'auto:good', transformation: [{ width: 1920, height: 1920, crop: 'limit' }] });
      doc.images.push({ url: r.secure_url, publicId: r.public_id });
    }
    await doc.save();
    res.json(doc);
  } catch (err) { res.status(err.statusCode || 500).json({ message: safeMsg(err, 'تعذر رفع الصورة') }); }
});
app.delete('/api/admin/programs/:id', requireAdminAuth, requirePermission('delete_product'), async (req, res) => {
  try {
    await ensureDBConnection();
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'البرنامج غير موجود' });
    const doc = await Program.findByIdAndDelete(req.params.id);
    if (!doc) return res.status(404).json({ message: 'البرنامج غير موجود' });
    for (const i of doc.images || []) if (i.publicId) { try { await cloudinary.uploader.destroy(i.publicId); } catch (_) {} }
    await logActivity('حذف برنامج', `تم حذف ${doc.name}`, req.adminUser.username);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ message: 'تعذر حذف البرنامج' }); }
});

app.get('/api/admin/coupons', requireAdminAuth, requireAnyPermission('manage_settings','manage_marketing'), async(req,res)=>{res.json(await Coupon.find().sort({createdAt:-1}).lean());});
app.post('/api/admin/coupons', requireAdminAuth, requireAnyPermission('manage_settings','manage_marketing'), async(req,res)=>{try{const code=sanitizePlainText(req.body?.code,40).toUpperCase();if(!code)return res.status(400).json({message:'كود الخصم مطلوب'});const doc=await Coupon.create({code,type:req.body?.type==='fixed'?'fixed':'percent',value:Math.max(0,Number(req.body?.value)||0),minSubtotal:Math.max(0,Number(req.body?.minSubtotal)||0),maxDiscount:Math.max(0,Number(req.body?.maxDiscount)||0),startsAt:parseOptionalDate(req.body?.startsAt),endsAt:parseOptionalDate(req.body?.endsAt),usageLimit:Math.max(0,Math.floor(Number(req.body?.usageLimit)||0)),enabled:req.body?.enabled!==false});await logActivity('إضافة كوبون',`تم إضافة كوبون ${code}`,req.adminUser.username);res.status(201).json(doc);}catch(err){res.status(400).json({message:err.code===11000?'كود الخصم موجود بالفعل':safeMsg(err,'بيانات الكوبون غير صالحة')});}});
app.put('/api/admin/coupons/:id', requireAdminAuth, requireAnyPermission('manage_settings','manage_marketing'), async(req,res)=>{try{const update={};['code','type','value','minSubtotal','maxDiscount','usageLimit','enabled'].forEach(k=>{if(req.body?.[k]!==undefined)update[k]=req.body[k]});if(update.code)update.code=sanitizePlainText(update.code,40).toUpperCase();if(update.type&&!['percent','fixed'].includes(update.type))update.type='percent';['value','minSubtotal','maxDiscount','usageLimit'].forEach(k=>{if(update[k]!==undefined)update[k]=Math.max(0,Number(update[k])||0)});if(req.body?.startsAt!==undefined)update.startsAt=parseOptionalDate(req.body.startsAt)||null;if(req.body?.endsAt!==undefined)update.endsAt=parseOptionalDate(req.body.endsAt)||null;const doc=await Coupon.findByIdAndUpdate(req.params.id,update,{new:true});if(!doc)return res.status(404).json({message:'الكوبون غير موجود'});res.json(doc);}catch(err){res.status(400).json({message:safeMsg(err,'بيانات الكوبون غير صالحة')});}});
app.delete('/api/admin/coupons/:id', requireAdminAuth, requireAnyPermission('manage_settings','manage_marketing'), async(req,res)=>{await Coupon.findByIdAndDelete(req.params.id);res.json({success:true});});
app.get('/api/admin/reviews', requireAdminAuth, requireAnyPermission('manage_settings','manage_marketing'), async(req,res)=>{try{const filter={};const status=sanitizePlainText(req.query?.status,20);const search=sanitizePlainText(req.query?.search,100);if(status&&['pending','published','rejected','hidden'].includes(status)){if(status==='published')filter.$or=[{status:'published'},{status:{$exists:false},approved:true}];else filter.status=status;}if(search)filter.$and=[{$or:[{name:{$regex:escapeRegexLiteral(search),$options:'i'}},{comment:{$regex:escapeRegexLiteral(search),$options:'i'}},{originalComment:{$regex:escapeRegexLiteral(search),$options:'i'}},{publishedComment:{$regex:escapeRegexLiteral(search),$options:'i'}}]}];const reviews=await Review.find(filter).populate('productId','title image sku').sort({createdAt:-1}).limit(500).lean();res.json(reviews.map(r=>({...r,status:r.status||(r.approved?'published':'pending'),originalComment:r.originalComment||r.comment||'',publishedComment:r.publishedComment||r.comment||''})));}catch(err){res.status(500).json({message:'تعذر تحميل التقييمات'});}});
app.put('/api/admin/reviews/:id', requireAdminAuth, requireAnyPermission('manage_settings','manage_marketing'), async(req,res)=>{try{const doc=await Review.findById(req.params.id);if(!doc)return res.status(404).json({message:'التقييم غير موجود'});const allowed=['pending','published','rejected','hidden'];let status=allowed.includes(req.body?.status)?req.body.status:null;if(req.body?.approved!==undefined&&!status)status=req.body.approved?'published':'hidden';if(req.body?.publishedComment!==undefined)doc.publishedComment=sanitizePlainText(req.body.publishedComment,800);if(!doc.originalComment)doc.originalComment=doc.comment||'';if(req.body?.storeReply!==undefined)doc.storeReply=sanitizePlainText(req.body.storeReply,800);if(status){doc.status=status;doc.approved=status==='published';}doc.moderatedBy=req.adminUser?.username||'';doc.moderatedAt=new Date();doc.updatedAt=new Date();await doc.save();await logActivity('مراجعة تقييم',`${doc.name} → ${doc.status}`,req.adminUser.username);res.json(doc);}catch(err){res.status(500).json({message:'تعذر تحديث التقييم'});}});
app.delete('/api/admin/reviews/:id', requireAdminAuth, requireAnyPermission('manage_settings','manage_marketing'), async(req,res)=>{const doc=await Review.findById(req.params.id);if(doc)await logActivity('حذف تقييم',`${doc.name} — ${doc.productId}`,req.adminUser.username);await Review.findByIdAndDelete(req.params.id);res.json({success:true});});
app.get('/api/admin/stock-notify', requireAdminAuth, requireAnyPermission('manage_settings','manage_marketing'), async(req,res)=>{res.json(await StockNotify.find().sort({createdAt:-1}).limit(500).lean());});
app.put('/api/admin/stock-notify/:id', requireAdminAuth, requireAnyPermission('manage_settings','manage_marketing'), async(req,res)=>{const status=['waiting','notified','cancelled'].includes(req.body?.status)?req.body.status:'waiting';const doc=await StockNotify.findByIdAndUpdate(req.params.id,{status,notifiedAt:status==='notified'?new Date():null},{new:true});res.json(doc);});
app.delete('/api/admin/stock-notify/:id', requireAdminAuth, requireAnyPermission('manage_settings','manage_marketing'), async(req,res)=>{await StockNotify.findByIdAndDelete(req.params.id);res.json({success:true});});

// جلب كل الأقسام
app.get('/api/categories', async (req, res) => {
  await ensureDBConnection();
  try {
    const categories = await Category.find().sort({ createdAt: 1 });
    res.json(categories);
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'خطأ أثناء جلب الأقسام' }));
  }
});

// إضافة قسم جديد
app.post('/api/categories', requireAdminAuth, requirePermission('manage_categories'), async (req, res) => {
  try {
    const name = sanitizePlainText(req.body?.name, 100);
    if (!name) return res.status(400).json({ message: 'اسم القسم مطلوب' });
    
    const existing = await Category.findOne({ name });
    if (existing) return res.status(400).json({ message: 'هذا القسم موجود بالفعل' });
    
    const newCategory = new Category({ name });
    await newCategory.save();
    await logActivity('إضافة قسم', `تم إضافة قسم جديد باسم: ${name}`, req.adminUser.username);
    res.status(201).json(newCategory);
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'خطأ أثناء إضافة القسم' }));
  }
});

// حذف قسم
app.delete('/api/categories/:name', requireAdminAuth, requirePermission('manage_categories'), async (req, res) => {
  try {
    const { name } = req.params;
    await Category.findOneAndDelete({ name });
    await logActivity('حذف قسم', `تم حذف القسم: ${name}`, req.adminUser.username);
    res.json({ message: 'تم حذف القسم بنجاح' });
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'خطأ أثناء حذف القسم' }));
  }
});

// تعديل اسم قسم وتحديث كل منتجاته
app.put('/api/categories/rename', requireAdminAuth, requirePermission('manage_categories'), async (req, res) => {
  try {
    const oldCategory = sanitizePlainText(req.body?.oldCategory, 100) || String(req.body?.oldCategory || '').slice(0, 100);
    const newCategory = sanitizePlainText(req.body?.newCategory, 100);
    if (!oldCategory || !newCategory) {
      return res.status(400).json({ message: 'الرجاء إرسال الاسم القديم والجديد للقسم' });
    }

    // تحديث في جدول الأقسام
    await Category.findOneAndUpdate({ name: oldCategory }, { name: newCategory });

    // تحديث في جدول المنتجات
    const result = await Product.updateMany(
      { category: oldCategory },
      { $set: { category: newCategory } }
    );
    await logActivity('تعديل قسم', `تم تغيير اسم القسم من "${oldCategory}" إلى "${newCategory}"`, req.adminUser.username);
    res.json({ 
      message: `تم تحديث اسم القسم بنجاح من "${oldCategory}" إلى "${newCategory}"`,
      modifiedCount: result.modifiedCount 
    });
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'خطأ أثناء تعديل اسم القسم' }));
  }
});

// --- Backup & Restore ---

// 1. Export Data (Backup)
app.get('/api/backup', requireAdminAuth, requirePermission('manage_backup'), async (req, res) => {
  try {
    const backupData = await buildCurrentBackupData();
    res.setHeader('Content-disposition', 'attachment; filename=technology-store-backup.json');
    res.setHeader('Content-type', 'application/json');
    res.send(JSON.stringify(backupData, null, 2));
    logActivity('تحميل نسخة احتياطية', `تم تنزيل نسخة احتياطية متضمنة طلبات الصيانة — IP ${getClientIp(req)}`, req.adminUser.username).catch(() => null);
    sendSecurityAlert('تحميل نسخة احتياطية', `${req.adminUser.username} من ${getClientIp(req)}`);
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'خطأ أثناء إنشاء النسخة الاحتياطية' }));
  }
});

// 2. Import Data (Restore)
// C3: parse + validate EVERYTHING first, take a safety backup, then replace inside one transaction.
const RESTORE_COLLECTIONS = [
  ['categories', Category], ['products', Product], ['settings', Settings], ['orders', Order], ['analytics', Analytics],
  ['coupons', Coupon], ['reviews', Review], ['stockNotify', StockNotify], ['returns', ReturnRequest],
  ['maintenance', MaintenanceRequest], ['maintenanceCatalog', MaintenanceCatalog], ['programs', Program]
];
const RESTORE_REQUIRED_KEYS = ['categories', 'products', 'settings'];
function isTransactionUnsupported(err) {
  return err && (err.code === 20 || /Transaction numbers are only allowed|replica set member or mongos|does not support transactions/i.test(String(err.message || '')));
}
async function replaceCollections(plan, session) {
  const opts = session ? { session } : {};
  for (const { Model, docs } of plan) {
    await Model.deleteMany({}, opts);
    if (docs.length) await Model.insertMany(docs, opts);
  }
}
app.post('/api/restore', requireAdminAuth, requirePermission('manage_backup'), async (req, res) => {
  try {
    if (!req.files || !req.files.backupFile) return res.status(400).json({ message: 'الرجاء إرفاق ملف النسخة الاحتياطية' });
    const file = req.files.backupFile;
    let backupData;
    try { backupData = JSON.parse(fs.readFileSync(file.tempFilePath, 'utf8')); }
    catch (_) { return res.status(400).json({ message: 'ملف غير صالح أو تالف' }); }
    finally { try { fs.unlinkSync(file.tempFilePath); } catch (_) {} }
    if (!backupData || typeof backupData !== 'object' || Array.isArray(backupData) || RESTORE_REQUIRED_KEYS.some(k => !Array.isArray(backupData[k]))) {
      return res.status(400).json({ message: 'ملف غير صالح أو تالف' });
    }
    await ensureDBConnection();

    // Current POS key is preserved; it is never read from the file (the file is not a trusted source for secrets).
    const currentSettings = await Settings.findOne().select('posApiKey').lean();
    const currentPosKey = currentSettings?.posApiKey || '';

    // 1) Build the plan from the allowed top-level keys only, and validate every document BEFORE touching the database.
    const plan = []; let invalidCount = 0;
    for (const [key, Model] of RESTORE_COLLECTIONS) {
      if (!Array.isArray(backupData[key])) continue;           // absent in the file => leave current data untouched
      const docs = [];
      for (const raw of backupData[key]) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { invalidCount++; continue; }
        const doc = { ...raw };
        if (key === 'categories') doc.name = sanitizePlainText(doc.name, 200);
        if (key === 'products') { doc.image = doc.image || '/assets/no-image.svg'; doc.category = sanitizePlainText(doc.category || 'غير مصنف', 200) || 'غير مصنف'; }
        if (key === 'settings') { delete doc.posApiKey; if (currentPosKey) doc.posApiKey = currentPosKey; }
        let verr = null;
        try { verr = new Model(doc).validateSync(); } catch (_) { verr = true; }
        if (verr) { invalidCount++; continue; }
        docs.push(doc);
      }
      plan.push({ key, Model, docs });
    }
    if (invalidCount > 0) {
      return res.status(400).json({ message: 'ملف النسخة الاحتياطية يحتوي على سجلات غير صالحة ولم يتم تغيير أي بيانات', invalidCount });
    }

    // 2) Safety backup right before the restore (aborts the restore if it fails).
    let snapshot;
    try {
      snapshot = await buildCurrentBackupData({ keepSecrets: true });
      if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET) {
        await createCloudBackup('pre-restore', req.adminUser.username);
      } else {
        console.warn('RESTORE: Cloudinary is not configured; only the in-memory rollback snapshot was taken.');
      }
    } catch (err) {
      console.error('RESTORE pre-backup failed:', err);
      return res.status(500).json({ message: 'تعذر إنشاء نسخة احتياطية قبل الاستعادة، لذلك لم يتم تغيير أي بيانات' });
    }
    const rollbackPlan = plan.map(({ key, Model }) => ({ Model, docs: snapshot[key] || [] }));

    // 3) Replace. Transaction when the deployment supports it; otherwise validate-first + rollback from the snapshot.
    try {
      let done = false;
      try {
        const dbSession = await mongoose.startSession();
        try { await dbSession.withTransaction(async () => { await replaceCollections(plan, dbSession); }); done = true; }
        finally { await dbSession.endSession(); }
      } catch (err) {
        if (!isTransactionUnsupported(err)) throw err;
      }
      if (!done) {
        try { await replaceCollections(plan); }
        catch (err) {
          console.error('RESTORE failed, rolling back from snapshot:', err);
          try { await replaceCollections(rollbackPlan); }
          catch (rbErr) { console.error('RESTORE ROLLBACK FAILED - use the pre-restore backup:', rbErr); }
          throw err;
        }
      }
    } catch (err) {
      console.error('RESTORE ERROR:', err);
      if (err && (err.code === 11000 || /E11000/.test(String(err.message || '')))) {
        return res.status(400).json({ message: 'ملف النسخة الاحتياطية يحتوي على سجلات مكررة ولم يتم تغيير أي بيانات' });
      }
      return res.status(500).json({ message: 'خطأ أثناء استعادة النسخة الاحتياطية' });
    }
    const counts = plan.map(x => `${x.key}:${x.docs.length}`).join(' ');
    await logActivity('استعادة نسخة احتياطية', `تم استعادة نسخة V${Number(backupData.backupVersion) || 2} (${counts}) — IP ${getClientIp(req)}`, req.adminUser.username);
    sendSecurityAlert('استعادة نسخة احتياطية', `${req.adminUser.username} من ${getClientIp(req)} (${counts})`);
    res.json({ message: 'تم استعادة النسخة الاحتياطية بنجاح!' });
  } catch (err) { console.error('RESTORE ERROR:', err); res.status(500).json({ message: 'خطأ أثناء استعادة النسخة الاحتياطية' }); }
});

// --- الـ API Routes ---

// 1. جلب المنتجات (محمية مع دعم allowDiskUse و Pagination لمنع الـ Memory Limit)
app.get('/api/products', optionalAdminAuth, async (req, res) => {
  try {
    await ensureDBConnection();
    res.set('Vary', 'Authorization');   // P1: the same URL answers differently for admins
    const productFilter = req.adminUser ? {} : { isHidden: { $ne: true } };
    let query = Product.find(productFilter)
      .sort({ createdAt: -1 })
      .limit(3000);

    // Public visitors must never receive the legacy/internal brand field because
    // some existing records contain supplier names. Admins still receive it for
    // backwards compatibility and data preservation.
    if (!req.adminUser) {
      // Send only fields used by the public storefront. This keeps mobile payloads small
      // and also guarantees internal supplier/Cloudinary management fields stay private.
      query = query.select('title category price offerPrice oldPrice description image additionalImages.url stockQuantity sku posItemId warranty publicBrand discountExpiresAt createdAt isFeatured merchPriority merchTier customBadge tags seoTitle seoDescription variants');
    }

    const products = await query.lean();
    res.setHeader('Cache-Control',req.adminUser ? 'no-store' : 'public, max-age=0, s-maxage=45, stale-while-revalidate=120');
    if (!req.adminUser && products.length) {
      topProductsCache = { data: products.slice(0, 4), timestamp: Date.now() };
    }
    res.json(products);
  } catch (error) {
    console.error('GET /api/products error:', error);
    console.error('[route-error]', error);
    res.status(500).json({ message: 'حدث خطأ غير متوقع' });
  }
});


// Read-only live availability endpoint. The website can verify the latest POS-synced stock
// before adding/increasing cart quantity, but it never changes stock itself.
app.get('/api/products/:id/availability', publicWriteLimiter, async (req, res) => {
  try {
    await ensureDBConnection();
    const product = await Product.findOne({ _id: req.params.id, isHidden: { $ne: true } })
      .select('stockQuantity variants.label variants.value variants.sku variants.stockQuantity lastSyncedAt')
      .lean();
    if (!product) return res.status(404).json({ message: 'المنتج غير موجود' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      productId: String(product._id),
      stockQuantity: Math.max(0, Number(product.stockQuantity) || 0),
      lastSyncedAt: product.lastSyncedAt || null,
      variants: (product.variants || []).map(v => ({
        label: v.label || 'الخيار',
        value: v.value || '',
        sku: v.sku || '',
        stockQuantity: Math.max(0, Number(v.stockQuantity) || 0)
      }))
    });
  } catch (err) {
    res.status(500).json({ message: 'تعذر التحقق من الكمية الحالية' });
  }
});


// C4: the old /api/emergency-clean route was removed on purpose. It deleted every product with an empty or
// default ('غير مصنف') category or a placeholder image, i.e. real catalogue items. Do not re-add it.


// 2. إضافة منتج جديد مع رفع الصور
app.post('/api/products', requireAdminAuth, requirePermission('add_product'), async (req, res) => {
  try {
    const { title, category, price, oldPrice, description, stockQuantity, sku, warranty, publicBrand, discountExpiresAt, isFeatured, merchPriority, merchTier, customBadge, tags, seoTitle, seoDescription, variants } = req.body;
    if (!title || !category || !price) {
      return res.status(400).json({ message: 'البيانات الأساسية (الاسم، القسم، السعر) مطلوبة' });
    }

    let image = '';
    let imagePublicId = '';
    const additionalImages = [];

    if (req.files && req.files.images) {
      const uploadedFiles = validateImageFiles(req.files.images);

      const mainResult = await cloudinary.uploader.upload(uploadedFiles[0].tempFilePath, {
        folder: 'technology_store',
        format: 'webp',
        quality: 'auto:good',
        transformation: [{ width: 1600, height: 1600, crop: 'limit' }]
      });
      image = mainResult.secure_url;
      imagePublicId = mainResult.public_id;

      for (let i = 1; i < uploadedFiles.length; i++) {
        const result = await cloudinary.uploader.upload(uploadedFiles[i].tempFilePath, {
          folder: 'technology_store',
          format: 'webp',
          quality: 'auto:good',
          transformation: [{ width: 1600, height: 1600, crop: 'limit' }]
        });
        additionalImages.push({ url: result.secure_url, publicId: result.public_id });
      }
    } else {
      const settings = await getOrCreateSettings();
      image = settings.defaultProductImage || '/assets/no-image.svg';
    }

    const descArray = description ? description.split('\n').filter(line => line.trim() !== '') : [];
    const normalizedVariants = normalizeVariants(variants);
    const effectiveStock = normalizedVariants.length ? normalizedVariants.reduce((sum, v) => sum + Math.max(0, Number(v.stockQuantity) || 0), 0) : (stockQuantity ? parseInt(stockQuantity, 10) : 1);

    const newProduct = new Product({
      title,
      category,
      price,
      oldPrice: oldPrice ? Number(oldPrice) : undefined,
      description: descArray,
      image: image,
      imagePublicId: imagePublicId,
      additionalImages: additionalImages,
      stockQuantity: effectiveStock,
      sku: sku || '',
      warranty: warranty || '',
      publicBrand: publicBrand || '',
      discountExpiresAt: discountExpiresAt ? new Date(discountExpiresAt) : undefined,
      isFeatured: parseBool(isFeatured),
      merchPriority: safeMerchPriority(merchPriority),
      merchTier: safeMerchTier(merchTier),
      customBadge: sanitizePlainText(customBadge, 40),
      tags: normalizeStringList(tags, 20),
      seoTitle: sanitizePlainText(seoTitle, 70),
      seoDescription: sanitizePlainText(seoDescription, 180),
      variants: normalizedVariants
    });

    await newProduct.save();
    await logActivity('إضافة منتج', `تم إضافة منتج جديد: ${title}`, req.adminUser.username);
    res.status(201).json(newProduct);
  } catch (err) {
    if (!err.statusCode) console.error('[route-error]', err);
    res.status(err.statusCode || 500).json({ message: safeMsg(err, 'خطأ أثناء إضافة المنتج') });
  }
});

// إضافة/تحديث منتجات متعددة (Bulk CSV Upsert)
app.post('/api/products/bulk', requireAdminAuth, requirePermission('manage_backup'), async (req, res) => {
  try {
    const productsArray = req.body;
    if (!Array.isArray(productsArray) || productsArray.length === 0) {
      return res.status(400).json({ message: 'بيانات غير صالحة، يجب إرسال مصفوفة منتجات.' });
    }

    const operations = productsArray.map(p => {
      const filter = p.sku ? { sku: p.sku } : { title: p.name || 'بدون اسم' };
      const update = {
        title: p.name || 'بدون اسم',
        category: p.category || 'أخرى',
        price: Number(p.price) || 0,
        oldPrice: p.oldPrice ? Number(p.oldPrice) : undefined,
        description: p.description ? p.description.split('\n') : [],
        stockQuantity: Number(p.stockQuantity) || 0,
        sku: p.sku || '',
        publicBrand: p.publicBrand || '',
        warranty: p.warranty || '',
        isFeatured: parseBool(p.isFeatured),
        customBadge: sanitizePlainText(p.customBadge, 40),
        tags: normalizeStringList(p.tags, 20),
        seoTitle: sanitizePlainText(p.seoTitle, 70),
        seoDescription: sanitizePlainText(p.seoDescription, 180)
      };

      // لا تكتب Placeholder فوق صورة موجودة عند استيراد CSV بدون عمود image.
      const incomingImage = typeof p.image === 'string' ? p.image.trim() : '';
      if (incomingImage) update.image = incomingImage;

      return {
        updateOne: {
          filter,
          update: {
            $set: update,
            $setOnInsert: { image: incomingImage || '/assets/no-image.svg' }
          },
          upsert: true
        }
      };
    });

    const result = await Product.bulkWrite(operations);
    const count = (result.upsertedCount || 0) + (result.modifiedCount || 0);
    await logActivity('استيراد منتجات', `تم استيراد/تحديث ${count} منتج من ملف CSV`, req.adminUser.username);
    res.status(201).json({ message: 'تم استيراد/تحديث المنتجات بنجاح', count, upserted: result.upsertedCount || 0, modified: result.modifiedCount || 0 });
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'خطأ أثناء استيراد المنتجات' }));
  }
});

// 3. تعديل كمية المخزون
app.put('/api/products/:id/quantity', requireAdminAuth, requirePermission('edit_product'), async (req, res) => {
  try {
    const { stockQuantity } = req.body;
    const updatedProduct = await Product.findByIdAndUpdate(
      req.params.id,
      { stockQuantity: parseInt(stockQuantity, 10) || 0 },
      { new: true }
    );
    if (!updatedProduct) return res.status(404).json({ message: 'المنتج غير موجود' });
    await logActivity('تعديل كمية', `تم تحديث مخزون المنتج "${updatedProduct.title}" ليصبح ${stockQuantity}`, req.adminUser.username);
    res.json(updatedProduct);
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'خطأ أثناء تحديث الكمية' }));
  }
});

// 4. تعديل منتج بالكامل (يدعم رفع صور جديدة)
app.put('/api/products/:id', requireAdminAuth, requirePermission('edit_product'), async (req, res) => {
  try {
    const { title, category, price, oldPrice, description, stockQuantity, sku, warranty, publicBrand, discountExpiresAt, isFeatured, merchPriority, merchTier, customBadge, tags, seoTitle, seoDescription, variants } = req.body;
    const descArray = description ? description.split('\n').filter(line => line.trim() !== '') : [];
    const normalizedVariants = normalizeVariants(variants);
    const effectiveStock = normalizedVariants.length ? normalizedVariants.reduce((sum, v) => sum + Math.max(0, Number(v.stockQuantity) || 0), 0) : (parseInt(stockQuantity, 10) || 0);
    
    const updateData = {
      title,
      category,
      price,
      oldPrice: oldPrice ? Number(oldPrice) : null,
      description: descArray,
      stockQuantity: effectiveStock,
      sku: sku || '',
      warranty: warranty || '',
      publicBrand: publicBrand || '',
      isFeatured: parseBool(isFeatured),
      merchPriority: safeMerchPriority(merchPriority),
      merchTier: safeMerchTier(merchTier),
      customBadge: sanitizePlainText(customBadge, 40),
      tags: normalizeStringList(tags, 20),
      seoTitle: sanitizePlainText(seoTitle, 70),
      seoDescription: sanitizePlainText(seoDescription, 180),
      variants: normalizedVariants
    };

    if (discountExpiresAt !== undefined) {
      updateData.discountExpiresAt = discountExpiresAt ? new Date(discountExpiresAt) : null;
    }

    // حذف صور مخصصة (إذا اختار المستخدم حذف صور معينة)
    if (req.body.imagesToDelete) {
      let idsToDelete = [];
      try { idsToDelete = JSON.parse(req.body.imagesToDelete); } catch(e) {}

      if (idsToDelete.length > 0) {
        const oldProduct = await Product.findById(req.params.id);
        if (oldProduct) {
          // حذف من Cloudinary فقط عندما يكون لدينا public_id حقيقي.
          for (const pid of idsToDelete) {
            if (!pid || pid === 'main' || String(pid).startsWith('main_') || String(pid).startsWith('legacy_add_')) continue;
            try { await cloudinary.uploader.destroy(pid); } catch(e) {}
          }

          // هل الصورة الأساسية ضمن المحذوفة؟ (يدعم المنتجات القديمة بدون imagePublicId)
          const legacyMainId = `main_${oldProduct._id}`;
          const mainDeleted = idsToDelete.includes(oldProduct.imagePublicId) || idsToDelete.includes('main') || idsToDelete.includes(legacyMainId);

          // تصفية الصور الإضافية المتبقية، بما فيها الصور القديمة التي ليس لها publicId.
          const remainingAdditional = (oldProduct.additionalImages || []).filter((img, index) => {
            const imageId = img.publicId || `legacy_add_${index}`;
            return !idsToDelete.includes(imageId);
          });

          if (mainDeleted) {
            // ترقية أول صورة إضافية متبقية لتكون الأساسية
            if (remainingAdditional.length > 0) {
              const promoted = remainingAdditional.shift();
              updateData.image = promoted.url;
              updateData.imagePublicId = promoted.publicId;
              updateData.additionalImages = remainingAdditional;
            } else {
              updateData.image = '';
              updateData.imagePublicId = '';
              updateData.additionalImages = [];
            }
          } else {
            updateData.additionalImages = remainingAdditional;
          }
        }
      }
    }

    // تطبيق الترتيب وتغيير الصورة الأساسية من الواجهة
    if (req.body.updatedImage !== undefined && req.body.updatedImage !== '') {
      updateData.image = req.body.updatedImage;
      updateData.imagePublicId = req.body.updatedImagePublicId || '';
    }
    if (req.body.updatedAdditionalImages !== undefined) {
      try {
        let addImgs = JSON.parse(req.body.updatedAdditionalImages);
        if (Array.isArray(addImgs)) {
          updateData.additionalImages = addImgs;
        }
      } catch(e) {}
    }

    // إذا تم رفع صور جديدة (إضافتها للصور الحالية)
    if (req.files && (req.files.image || req.files.images)) {
      const uploadedFiles = validateImageFiles(req.files.images || req.files.image);

      const currentProduct = await Product.findById(req.params.id);
      const currentImage = String(currentProduct?.image || '');
      const isPlaceholder = !currentImage || /placehold\.co|no-image|No\+Image/i.test(currentImage);
      const hasMainImage = updateData.image || (currentProduct && currentProduct.image);

      if (!hasMainImage || isPlaceholder || req.body.replaceMain === 'true') {
        const oldMainUrl = updateData.image || currentProduct?.image;
        const oldMainPublicId = updateData.imagePublicId || currentProduct?.imagePublicId;

        // لا توجد صورة أساسية أو طلب المستخدم استبدالها → أول صورة جديدة تصبح الأساسية
        const mainResult = await cloudinary.uploader.upload(uploadedFiles[0].tempFilePath, {
          folder: 'technology_store',
          format: 'webp',
          quality: 'auto:good',
          transformation: [{ width: 1600, height: 1600, crop: 'limit' }]
        });
        updateData.image = mainResult.secure_url;
        updateData.imagePublicId = mainResult.public_id;

        // باقي الصور تكون إضافية
        const newAdditional = updateData.additionalImages || currentProduct?.additionalImages || [];
        
        // إذا كنا نستبدل الصورة الأساسية القديمة، ننقلها للصور الإضافية (إلا إذا تم حذفها)
        if (req.body.replaceMain === 'true' && oldMainUrl && !isPlaceholder) {
            let idsToDelete = [];
            try { idsToDelete = JSON.parse(req.body.imagesToDelete); } catch(e) {}
            if (!idsToDelete.includes(oldMainPublicId) && !idsToDelete.includes('main')) {
                newAdditional.push({ url: oldMainUrl, publicId: oldMainPublicId });
            }
        }

        for (let i = 1; i < uploadedFiles.length; i++) {
          const result = await cloudinary.uploader.upload(uploadedFiles[i].tempFilePath, {
            folder: 'technology_store',
            format: 'webp',
            quality: 'auto:good',
            transformation: [{ width: 1600, height: 1600, crop: 'limit' }]
          });
          newAdditional.push({ url: result.secure_url, publicId: result.public_id });
        }
        updateData.additionalImages = newAdditional;
      } else {
        // توجد صورة أساسية → كل الصور الجديدة تُضاف كإضافية
        const existingAdditional = updateData.additionalImages || currentProduct?.additionalImages || [];
        for (let i = 0; i < uploadedFiles.length; i++) {
          const result = await cloudinary.uploader.upload(uploadedFiles[i].tempFilePath, {
            folder: 'technology_store',
            format: 'webp',
            quality: 'auto:good',
            transformation: [{ width: 1600, height: 1600, crop: 'limit' }]
          });
          existingAdditional.push({ url: result.secure_url, publicId: result.public_id });
        }
        updateData.additionalImages = existingAdditional;
      }
    }

    const updatedProduct = await Product.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true }
    );
    
    if (!updatedProduct) return res.status(404).json({ message: 'المنتج غير موجود' });
    await logActivity('تعديل منتج', `تم تعديل بيانات المنتج: ${updatedProduct.title}`, req.adminUser.username);
    res.json(updatedProduct);
  } catch (err) {
    if (!err.statusCode) console.error('[route-error]', err);
    res.status(err.statusCode || 500).json({ message: safeMsg(err, 'خطأ أثناء تحديث المنتج') });
  }
});

// 5. تبديل حالة إخفاء/إظهار منتج
app.put('/api/products/:id/toggle-visibility', requireAdminAuth, requirePermission('edit_product'), async (req, res) => {
  try {
    const { isHidden } = req.body;
    const updatedProduct = await Product.findByIdAndUpdate(
      req.params.id,
      { isHidden: isHidden === true, visibilityManuallySet: true },
      { new: true }
    );
    if (!updatedProduct) return res.status(404).json({ message: 'المنتج غير موجود' });
    
    await logActivity(isHidden ? 'إخفاء منتج' : 'إظهار منتج', `تم ${isHidden ? 'إخفاء' : 'إظهار'} المنتج: ${updatedProduct.title}`, req.adminUser.username);
    res.json(updatedProduct);
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'خطأ أثناء تغيير حالة المنتج' }));
  }
});

// 6. حذف منتج نهائياً وحذف صوره من Cloudinary
app.delete('/api/products/:id', requireAdminAuth, requirePermission('delete_product'), async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).json({ message: 'المنتج غير موجود' });

    // حذف الصورة الأساسية من كلاوديناري
    if (product.imagePublicId) {
      await cloudinary.uploader.destroy(product.imagePublicId);
    }
    
    // حذف الصور الإضافية من كلاوديناري
    if (product.additionalImages && product.additionalImages.length > 0) {
      for (const img of product.additionalImages) {
        if (img.publicId) await cloudinary.uploader.destroy(img.publicId);
      }
    }

    await Product.findByIdAndDelete(req.params.id);
    await logActivity('حذف منتج', `تم حذف المنتج: ${product.title}`, req.adminUser.username);
    res.json({ message: 'تم حذف المنتج وصوره بنجاح' });
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'خطأ أثناء حذف المنتج' }));
  }
});

// --- الـ API Routes الخاصة بإعدادات المتجر ---

// 1. جلب الإعدادات
app.get('/api/settings', optionalAdminAuth, async (req, res) => {
  try {
    await ensureDBConnection();
    const settings = await getOrCreateSettings();
    const data = settings.toObject();
    // V9: لا نرسل نص إشعار تتبع للواجهة العامة ولا نعرض أي popup للعميل.
    delete data.privacyNotice;
    const permissions = Array.isArray(req.adminUser?.permissions) ? req.adminUser.permissions : [];
    const canViewPrivateSettings = permissions.includes('all') || permissions.includes('manage_settings');
    // H1: the POS key is never sent back, not even to admins. Only a "configured" flag and the last 4 characters.
    const storedPosKey = String(data.posApiKey || '').trim();
    delete data.posApiKey;
    if (canViewPrivateSettings) {
      data.posApiKeyConfigured = Boolean(storedPosKey);
      data.posApiKeyMasked = storedPosKey ? `••••${storedPosKey.slice(-4)}` : '';
    } else {
      delete data.promoBannerImagePublicId;
    }
    const isPushConfigured = pushConfigured();
    data.pushAvailable = Boolean(isPushConfigured);
    data.pushPublicKey = isPushConfigured ? String(process.env.VAPID_PUBLIC_KEY || '').trim() : '';
    data.promoBannerActive = Boolean(data.promoBannerEnabled && isWindowActive(data.promoBannerStartsAt, data.promoBannerEndsAt));
    data.seasonalEffectActive = Boolean(data.seasonalEffectEnabled && data.seasonalEffect !== 'off' && isWindowActive(data.seasonalEffectStartsAt, data.seasonalEffectEndsAt));
    applyOccasionOverlay(data);
    if (!canViewPrivateSettings && Array.isArray(data.occasions)) data.occasions = data.occasions.map(({ imagePublicId, ...rest }) => rest);
    res.json(data);
  } catch (err) {
    console.error('GET /api/settings', err);
    res.status(500).json({ message: 'خطأ في جلب الإعدادات' });
  }
});


// Limited marketing setting: do not grant marketers access to general settings or POS keys.
app.put('/api/admin/offers-label', requireAdminAuth, requireAnyPermission('manage_settings','manage_marketing'), async (req, res) => {
  try {
    await ensureDBConnection();
    if (typeof req.body?.label !== 'string') return res.status(400).json({ message: 'اسم القسم مطلوب' });
    const label = sanitizePlainText(req.body.label, 80);
    if (!label) return res.status(400).json({ message: 'اكتب اسمًا صالحًا للقسم' });
    const settings = await getOrCreateSettings();
    settings.offersCategoryLabel = label;
    await settings.save();
    await logActivity('تعديل اسم قسم العروض', label, req.adminUser.username);
    res.json({ offersCategoryLabel: label });
  } catch (err) {
    console.error('Offers label update:', err);
    res.status(500).json({ message: 'تعذر حفظ اسم قسم العروض' });
  }
});

// 2. تحديث الإعدادات العامة (الصور، تفعيل الشحن، الخ)
app.post('/api/settings', requireAdminAuth, requirePermission('manage_settings'), async (req, res) => {
  try {
    const settings = await getOrCreateSettings();
    let updated = false;
    let logMessage = '';

    // رفع اللوجو الخاص بالمتجر
    if (req.files && req.files.storeLogo) {
      const [storeLogoFile] = validateImageFiles(req.files.storeLogo);
      const result = await cloudinary.uploader.upload(storeLogoFile.tempFilePath, {
        folder: 'technology_store_settings',
        format: 'webp',
        quality: 'auto'
      });
      settings.storeLogo = result.secure_url;
      updated = true;
      logMessage = logMessage ? logMessage + ' ولوجو المتجر' : 'تحديث لوجو المتجر';
    }

    if (req.files && req.files.defaultProductImage) {
      const [defaultProductImageFile] = validateImageFiles(req.files.defaultProductImage);
      const result = await cloudinary.uploader.upload(defaultProductImageFile.tempFilePath, {
        folder: 'technology_store_settings',
        format: 'webp',
        quality: 'auto'
      });
      settings.defaultProductImage = result.secure_url;
      updated = true;
      logMessage = 'تحديث اللوجو الافتراضي';
    }

    if (req.files && req.files.lightHeroImage) {
      const [lightHeroImageFile] = validateImageFiles(req.files.lightHeroImage);
      const result = await cloudinary.uploader.upload(lightHeroImageFile.tempFilePath, {
        folder: 'technology_store_settings',
        format: 'webp',
        quality: 'auto'
      });
      settings.lightHeroImage = result.secure_url;
      updated = true;
      logMessage = logMessage ? logMessage + ' وخلفية الفاتح' : 'تحديث خلفية الوضع الفاتح';
    }

    if (req.files && req.files.darkHeroImage) {
      const [darkHeroImageFile] = validateImageFiles(req.files.darkHeroImage);
      const result = await cloudinary.uploader.upload(darkHeroImageFile.tempFilePath, {
        folder: 'technology_store_settings',
        format: 'webp',
        quality: 'auto'
      });
      settings.darkHeroImage = result.secure_url;
      updated = true;
      logMessage = logMessage ? logMessage + ' وخلفية الغامق' : 'تحديث خلفية الوضع الغامق';
    }

    if (req.files && req.files.promoBannerImage) {
      const [promoBannerFile] = validateImageFiles(req.files.promoBannerImage);
      const oldPublicId = settings.promoBannerImagePublicId;
      const result = await cloudinary.uploader.upload(promoBannerFile.tempFilePath, {
        folder: 'technology_store_settings', format: 'webp', quality: 'auto'
      });
      settings.promoBannerImage = result.secure_url;
      settings.promoBannerImagePublicId = result.public_id;
      updated = true;
      logMessage = logMessage ? logMessage + ' وبانر العروض' : 'تحديث بانر العروض';
      if (oldPublicId && oldPublicId !== result.public_id) cloudinary.uploader.destroy(oldPublicId).catch(() => {});
    }

    if (req.body && req.body.isShippingEnabled !== undefined) {
      settings.isShippingEnabled = req.body.isShippingEnabled === 'true' || req.body.isShippingEnabled === true;
      updated = true;
      logMessage = logMessage ? logMessage + ' وإعدادات الشحن' : `تم ${settings.isShippingEnabled ? 'تفعيل' : 'إيقاف'} الشحن`;
    }

    if (req.body && req.body.pickupEnabled !== undefined) { settings.pickupEnabled = parseBool(req.body.pickupEnabled); updated = true; }
    if (req.body && req.body.freeShippingThreshold !== undefined) { settings.freeShippingThreshold = Math.max(0, Number(req.body.freeShippingThreshold) || 0); updated = true; }
    if (req.body && req.body.shippingInstructions !== undefined) { settings.shippingInstructions = sanitizePlainText(req.body.shippingInstructions, 500); updated = true; }
    if (req.body && req.body.paymentCashOnDelivery !== undefined) { settings.paymentCashOnDelivery = parseBool(req.body.paymentCashOnDelivery); updated = true; }
    if (req.body && req.body.paymentInstapay !== undefined) { settings.paymentInstapay = parseBool(req.body.paymentInstapay); updated = true; }
    if (req.body && req.body.paymentStorePickup !== undefined) { settings.paymentStorePickup = parseBool(req.body.paymentStorePickup); updated = true; }
    if (req.body && req.body.instapayHandle !== undefined) { settings.instapayHandle = sanitizePlainText(req.body.instapayHandle, 120); updated = true; }
    if (req.body && req.body.shippingZones !== undefined) {
      let zones = req.body.shippingZones;
      if (typeof zones === 'string') { try { zones = JSON.parse(zones); } catch (_) { zones = []; } }
      if (!Array.isArray(zones)) zones = [];
      settings.shippingZones = zones.slice(0, 100).map(z => ({
        name: sanitizePlainText(z?.name, 100), governorate: sanitizePlainText(z?.governorate || z?.name, 100),
        fee: Math.max(0, Number(z?.fee) || 0), eta: sanitizePlainText(z?.eta, 80), enabled: z?.enabled !== false
      })).filter(z => z.name);
      updated = true;
    }

    if (req.body && req.body.posApiKey !== undefined) {
      const newPosKey = String(req.body.posApiKey).trim();
      if (newPosKey.length < 32) return res.status(400).json({ message: 'مفتاح الـ POS يجب ألا يقل عن 32 حرفاً' });
      settings.posApiKey = newPosKey;
      updated = true;
      logMessage = logMessage ? logMessage + ' ومفتاح الـ POS' : 'تم تحديث مفتاح ربط الـ POS';
    }

    if (req.body && req.body.isCrossSellEnabled !== undefined) {
      settings.isCrossSellEnabled = req.body.isCrossSellEnabled === 'true' || req.body.isCrossSellEnabled === true;
      updated = true;
    }

    if (req.body && req.body.isQuickBuyEnabled !== undefined) {
      settings.isQuickBuyEnabled = req.body.isQuickBuyEnabled === 'true' || req.body.isQuickBuyEnabled === true;
      updated = true;
    }

    if (req.body && req.body.isPixelEnabled !== undefined) {
      settings.isPixelEnabled = req.body.isPixelEnabled === 'true' || req.body.isPixelEnabled === true;
      updated = true;
    }

    if (req.body && req.body.fbPixelId !== undefined) {
      settings.fbPixelId = String(req.body.fbPixelId).trim();
      updated = true;
    }

    if (req.body && req.body.whatsappNumber !== undefined) {
      const normalized = normalizePhoneNumber(req.body.whatsappNumber);
      if (!normalized || normalized.length < 8) return res.status(400).json({ message: 'رقم واتساب غير صالح' });
      settings.whatsappNumber = normalized;
      updated = true;
      logMessage = logMessage ? logMessage + ' وروابط التواصل' : 'تحديث روابط التواصل';
    }
    if (req.body && req.body.whatsappChannelUrl !== undefined) {
      const url = normalizePublicUrl(req.body.whatsappChannelUrl, ['whatsapp.com']);
      if (!url && String(req.body.whatsappChannelUrl || '').trim()) return res.status(400).json({ message: 'رابط قناة واتساب غير صالح' });
      settings.whatsappChannelUrl = url;
      updated = true;
    }
    if (req.body && req.body.facebookUrl !== undefined) {
      const url = normalizePublicUrl(req.body.facebookUrl, ['facebook.com', 'fb.com']);
      if (!url && String(req.body.facebookUrl || '').trim()) return res.status(400).json({ message: 'رابط فيسبوك غير صالح' });
      settings.facebookUrl = url;
      updated = true;
    }
    if (req.body && req.body.instagramUrl !== undefined) {
      const url = normalizePublicUrl(req.body.instagramUrl, ['instagram.com']);
      if (!url && String(req.body.instagramUrl || '').trim()) return res.status(400).json({ message: 'رابط إنستجرام غير صالح' });
      settings.instagramUrl = url;
      updated = true;
    }
    if (req.body && req.body.telegramUrl !== undefined) {
      const url = normalizePublicUrl(req.body.telegramUrl, ['t.me', 'telegram.me']);
      if (!url && String(req.body.telegramUrl || '').trim()) return res.status(400).json({ message: 'رابط تليجرام غير صالح' });
      settings.telegramUrl = url;
      updated = true;
    }
    if (req.body && req.body.tiktokUrl !== undefined) {
      const url = normalizePublicUrl(req.body.tiktokUrl, ['tiktok.com']);
      if (!url && String(req.body.tiktokUrl || '').trim()) return res.status(400).json({ message: 'رابط TikTok غير صالح' });
      settings.tiktokUrl = url;
      updated = true;
    }
    if (req.body && req.body.xUrl !== undefined) {
      const url = normalizePublicUrl(req.body.xUrl, ['x.com', 'twitter.com']);
      if (!url && String(req.body.xUrl || '').trim()) return res.status(400).json({ message: 'رابط X غير صالح' });
      settings.xUrl = url;
      updated = true;
    }

    const boolFields = ['enableWishlist','enableCompare','enableRecentlyViewed','enableSmartSearch','showHomeCollections','promoBannerEnabled','seasonalEffectEnabled','pushEnabled'];
    boolFields.forEach(field => {
      if (req.body && req.body[field] !== undefined) { settings[field] = parseBool(req.body[field]); updated = true; }
    });
    if (req.body && req.body.lowStockThreshold !== undefined) { settings.lowStockThreshold = Math.max(1, Math.min(99, Number(req.body.lowStockThreshold) || 3)); updated = true; }
    if (req.body && req.body.newProductDays !== undefined) { settings.newProductDays = Math.max(1, Math.min(365, Number(req.body.newProductDays) || 30)); updated = true; }
    const textFields = {
      promoBannerText: 220, promoBannerButtonText: 40, seasonalMessage: 160
    };
    Object.entries(textFields).forEach(([field,max]) => {
      if (req.body && req.body[field] !== undefined) { settings[field] = sanitizePlainText(req.body[field], max); updated = true; }
    });
    if (req.body && req.body.promoBannerLink !== undefined) {
      const raw = String(req.body.promoBannerLink || '').trim();
      const normalized = raw.startsWith('/') ? raw.slice(0, 300) : normalizePublicUrl(raw);
      if (raw && !normalized) return res.status(400).json({ message: 'رابط البانر غير صالح' });
      settings.promoBannerLink = normalized || '/products'; updated = true;
    }
    const dateFields = ['promoBannerStartsAt','promoBannerEndsAt','seasonalEffectStartsAt','seasonalEffectEndsAt'];
    dateFields.forEach(field => {
      if (req.body && req.body[field] !== undefined) { settings[field] = parseOptionalDate(req.body[field]) || null; updated = true; }
    });
    if (req.body && req.body.seasonalEffect !== undefined) {
      const allowed = new Set(['off','snow','hearts','spring','autumn','ramadan','eid','confetti']);
      const value = String(req.body.seasonalEffect || 'off'); settings.seasonalEffect = allowed.has(value) ? value : 'off'; updated = true;
    }
    if (req.body && req.body.seasonalEffectIntensity !== undefined) {
      const allowed = new Set(['low','medium','high']); const value = String(req.body.seasonalEffectIntensity || 'medium');
      settings.seasonalEffectIntensity = allowed.has(value) ? value : 'medium'; updated = true;
    }

    if (req.body && req.body.occasions !== undefined) {
      const existing = Array.isArray(settings.occasions) ? settings.occasions : [];
      const list = sanitizeOccasionsInput(req.body.occasions, existing);
      const byId = new Map(existing.map(o => [String(o.id), o]));
      const toDestroy = new Set();
      for (const o of list) {
        const prev = byId.get(o.id);
        const file = req.files && req.files['occasionImage_' + o.id];
        if (file) {
          const [f] = validateImageFiles(file);
          const r = await cloudinary.uploader.upload(f.tempFilePath, { folder: 'technology_store_settings', format: 'webp', quality: 'auto' });
          if (o.imagePublicId) toDestroy.add(o.imagePublicId);
          o.image = r.secure_url; o.imagePublicId = r.public_id;
        } else if (o.removeImage) {
          if (o.imagePublicId) toDestroy.add(o.imagePublicId);
          o.image = ''; o.imagePublicId = '';
        } else if (!prev && o.imageFrom === 'legacy' && !settings.occasionsManaged && settings.promoBannerImage) {
          o.image = settings.promoBannerImage; o.imagePublicId = settings.promoBannerImagePublicId || '';
        } else if (!prev && o.imageFrom && byId.get(o.imageFrom)) {
          o.image = byId.get(o.imageFrom).image || ''; o.imagePublicId = '';
        }
        delete o.removeImage; delete o.imageFrom;
      }
      const kept = new Set(list.map(o => o.imagePublicId).filter(Boolean));
      existing.forEach(o => { if (o.imagePublicId && !kept.has(o.imagePublicId)) toDestroy.add(o.imagePublicId); });
      kept.forEach(id => toDestroy.delete(id));
      settings.occasions = list; settings.occasionsManaged = true; settings.markModified('occasions');
      toDestroy.forEach(id => cloudinary.uploader.destroy(id).catch(() => {}));
      updated = true; logMessage = logMessage ? logMessage + ' والمناسبات' : `تحديث المناسبات (${list.length})`;
    }

    if (!updated) {
      return res.status(400).json({ message: 'لم يتم إرسال أي بيانات لتحديثها' });
    }

    await settings.save();
    await logActivity('تعديل إعدادات', `${logMessage || 'تم تحديث إعدادات المتجر'} — IP ${getClientIp(req)}`, req.adminUser.username);
    const out = settings.toObject ? settings.toObject() : { ...settings };
    const savedPosKey = String(out.posApiKey || '').trim();
    delete out.posApiKey;                                   // H1: never echo the key back
    out.posApiKeyConfigured = Boolean(savedPosKey);
    out.posApiKeyMasked = savedPosKey ? `••••${savedPosKey.slice(-4)}` : '';
    applyOccasionOverlay(out);
    res.json(out);
  } catch (err) {
    if (!err.statusCode) console.error('POST /api/settings', err);
    res.status(err.statusCode || 500).json({ message: safeMsg(err, 'خطأ أثناء تحديث الإعدادات') });
  }
});

// --- الـ API Routes الخاصة بالإحصائيات (Centralized Analytics) ---
// Smart search suggestions. Small payload, public and read-only.
app.get('/api/products/suggest', async (req, res) => {
  try {
    await ensureDBConnection();
    const q = sanitizePlainText(req.query.q, 80);
    if (!q) return res.json([]);
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    const items = await Product.find({ isHidden: { $ne: true }, stockQuantity: { $gt: 0 }, $or: [
      { title: regex }, { sku: regex }, { publicBrand: regex }, { category: regex }, { tags: regex }
    ]}).select('title price image sku publicBrand category stockQuantity').limit(8).lean();
    res.json(items);
  } catch (err) { res.status(500).json([]); }
});

// Optional Web Push subscriptions. Notifications use native VAPID signing and an empty push ping,
// so no extra npm package is required. The service worker then fetches the latest public message.
app.get('/api/push/latest', publicWriteLimiter, async (req, res) => {
  try {
    const settings = await getOrCreateSettings();
    res.set('Cache-Control', 'no-store');
    res.json({
      title: settings.pushLastTitle || 'TECHNOLOGY STORE',
      body: settings.pushLastBody || 'لدينا تحديث جديد في المتجر',
      url: settings.pushLastUrl || '/products',
      icon: settings.storeLogo || '/icon-192.png',
      sentAt: settings.pushLastSentAt || null
    });
  } catch (_) { res.json({ title: 'TECHNOLOGY STORE', body: 'لدينا تحديث جديد في المتجر', url: '/products', icon: '/icon-192.png' }); }
});
app.post('/api/push/subscribe', publicWriteLimiter, async (req, res) => {
  try {
    if (!pushConfigured()) return res.status(503).json({ message: 'Push notifications are not configured' });
    const sub = req.body || {};
    const okStr = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
    if (!okStr(sub.endpoint, 600) || !okStr(sub.keys?.p256dh, 200) || !okStr(sub.keys?.auth, 100) || !isTrustedPushEndpoint(sub.endpoint)) return res.status(400).json({ message: 'اشتراك غير صالح' });
    await ensureDBConnection();
    await PushSubscription.findOneAndUpdate(
      { endpoint: String(sub.endpoint) },
      { endpoint: String(sub.endpoint), keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) }, userAgent: String(req.headers['user-agent'] || '').slice(0, 300), lastSeenAt: new Date() },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ message: 'تعذر حفظ اشتراك التنبيهات' }); }
});
app.delete('/api/push/subscribe', publicWriteLimiter, async (req, res) => {
  try {
    // M2: removing a subscription needs the endpoint AND both keys, and all three must match the stored record.
    const { endpoint, keys } = req.body || {};
    if (typeof endpoint !== 'string' || typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string' || !endpoint || endpoint.length > 600) return res.status(400).json({ message: 'اشتراك غير صالح' });
    await ensureDBConnection();
    await PushSubscription.deleteOne({ endpoint, 'keys.p256dh': keys.p256dh, 'keys.auth': keys.auth });
    res.json({ ok: true });
  } catch (_) { res.json({ ok: true }); }
});
app.post('/api/admin/push/send', requireAdminAuth, requirePermission('manage_settings'), async (req, res) => {
  try {
    if (!pushConfigured()) return res.status(503).json({ message: 'اضبط VAPID_PUBLIC_KEY و VAPID_PRIVATE_KEY أولاً' });
    const settings = await getOrCreateSettings();
    if (!settings.pushEnabled) return res.status(400).json({ message: 'فعّل Push Notifications من إعدادات المتجر أولاً' });
    const title = sanitizePlainText(req.body?.title, 80) || 'TECHNOLOGY STORE';
    const body = sanitizePlainText(req.body?.body, 180) || 'لدينا تحديث جديد في المتجر';
    const requestedUrl = String(req.body?.url || '/products').trim();
    const url = requestedUrl.startsWith('/') ? requestedUrl.slice(0, 300) : '/products';
    settings.pushLastTitle = title; settings.pushLastBody = body; settings.pushLastUrl = url; settings.pushLastSentAt = new Date();
    await settings.save();
    const subs = await PushSubscription.find().limit(5000).lean();
    let sent = 0, removed = 0, failed = 0;
    const queue = [...subs];
    const workers = Array.from({ length: Math.min(12, queue.length || 1) }, async () => {
      while (queue.length) {
        const sub = queue.shift();
        try {
          const status = await sendEmptyWebPush(sub.endpoint);
          if (status >= 200 && status < 300) sent++;
          else if ([404, 410].includes(status)) { await PushSubscription.deleteOne({ _id: sub._id }); removed++; }
          else failed++;
        } catch (_) { failed++; }
      }
    });
    await Promise.all(workers);
    await logActivity('إرسال إشعار', `Push: ناجح ${sent} — محذوف ${removed} — فشل ${failed}`, req.adminUser.username);
    res.json({ ok: true, sent, removed, failed, total: subs.length });
  } catch (err) { (console.error('[route-error]', err), res.status(500).json({ message: 'تعذر إرسال الإشعار' })); }
});

let confirmedSalesCache = { until: 0, counts: {} };
async function recentConfirmedSalesCounts() {
  if (Date.now() < confirmedSalesCache.until) return confirmedSalesCache.counts;
  const since = new Date(Date.now() - 90 * 86400000);
  const rows = await Order.aggregate([
    { $match: {
      createdAt: { $gte: since },
      posInvoiceId: { $type: 'string', $ne: '' },
      status: { $ne: 'cancelled' }, paymentStatus: { $ne: 'refunded' }
    } },
    { $unwind: '$items' },
    { $match: { 'items.productId': { $ne: null } } },
    { $group: { _id: '$items.productId', quantity: { $sum: '$items.quantity' } } }
  ]);
  const counts = Object.fromEntries(rows.map(row => [String(row._id), Math.max(0, Number(row.quantity) || 0)]));
  confirmedSalesCache = { until: Date.now() + 5 * 60 * 1000, counts };
  return counts;
}
app.get('/api/analytics/popular', async (req, res) => {
  try {
    await ensureDBConnection();
    const [doc, counts] = await Promise.all([getOrCreateAnalytics(), recentConfirmedSalesCounts().catch(() => ({}))]);
    res.json({ views: doc.views || {}, cart_adds: doc.cart_adds || {}, whatsapp_orders: doc.whatsapp_orders || {}, confirmed_sales: counts });
  } catch (_) { res.json({ views:{}, cart_adds:{}, whatsapp_orders:{}, confirmed_sales:{} }); }
});

app.get('/api/analytics', requireAdminAuth, requirePermission('view_reports'), async (req, res) => {
  await ensureDBConnection();
  try {
    const doc = await getOrCreateAnalytics();
    res.json(doc);
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'خطأ في جلب الإحصائيات' }));
  }
});


// Monthly report archive. Raw analytics data is kept; these snapshots make each closed month easy to browse.
app.get('/api/admin/analytics/archives', requireAdminAuth, requirePermission('view_reports'), async (req, res) => {
  try {
    await ensureDBConnection();
    const limit = Math.max(1, Math.min(60, parseInt(req.query.limit) || 24));
    const archives = await AnalyticsMonthlyArchive.find({}).sort({ month: -1 }).limit(limit).lean();
    res.json({ archives, previousMonth: previousClosedAnalyticsMonth() });
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'تعذر تحميل أرشيف التقارير' }));
  }
});

app.post('/api/admin/analytics/archives/ensure-previous', requireAdminAuth, requirePermission('view_reports'), async (req, res) => {
  try {
    await ensureDBConnection();
    const month = previousClosedAnalyticsMonth();
    const archive = await buildMonthlyAnalyticsArchive(month);
    res.json({ success: true, archive });
  } catch (err) {
    console.error('[route-error]', err);
    res.status(400).json({ message: safeMsg(err, 'تعذر أرشفة الشهر السابق') });
  }
});

app.post('/api/admin/analytics/archives/:month', requireAdminAuth, requirePermission('view_reports'), async (req, res) => {
  try {
    await ensureDBConnection();
    const archive = await buildMonthlyAnalyticsArchive(req.params.month);
    await logActivity('أرشفة تقرير شهري', `تم إنشاء/تحديث أرشيف ${archive.month}`, req.adminUser?.username || 'نظام');
    res.json({ success: true, archive });
  } catch (err) {
    console.error('[route-error]', err);
    res.status(400).json({ message: safeMsg(err, 'تعذر إنشاء الأرشيف') });
  }
});

app.get('/api/admin/analytics/archives/:month', requireAdminAuth, requirePermission('view_reports'), async (req, res) => {
  try {
    await ensureDBConnection();
    const bounds = analyticsMonthBounds(req.params.month);
    if (!bounds) return res.status(400).json({ message: 'صيغة الشهر غير صحيحة' });
    const archive = await AnalyticsMonthlyArchive.findOne({ month: bounds.month }).lean();
    if (!archive) return res.status(404).json({ message: 'هذا الشهر غير موجود في الأرشيف بعد' });
    res.json(archive);
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'تعذر فتح الأرشيف' }));
  }
});

// H5: CSP violation reports (Report-Only policy in vercel.json). Logged to the Vercel logs only, truncated, no storage.
app.post('/api/csp-report', cspReportLimiter, express.json({ type: () => true, limit: '20kb' }), (req, res) => {
  try { console.warn('CSP-REPORT', JSON.stringify(req.body || {}).slice(0, 600)); } catch (_) {}
  res.status(204).end();
});

app.post('/api/analytics/track', analyticsLimiter, async (req, res) => {
  try {
    await ensureDBConnection();
    const body = req.body || {};
    const type = String(body.type || '');
    const doc = await getOrCreateAnalytics();

    if (type === 'page_visit') {
      const page = String(body.page || 'index.html');
      if (!/^[a-zA-Z0-9_./-]{1,80}$/.test(page) || page.includes('..')) return res.status(400).json({ message: 'invalid page' });
      const pVisits = { ...(doc.page_visits || {}) };
      if (!(page in pVisits) && Object.keys(pVisits).length >= MAX_ANALYTICS_KEYS) return res.json({ success: true, ignored: true });
      doc.total_visits = (doc.total_visits || 0) + 1;
      pVisits[page] = (pVisits[page] || 0) + 1;
      doc.page_visits = pVisits;
      const today = new Date().toISOString().split('T')[0];
      const dVisits = { ...(doc.daily_visits || {}) };
      dVisits[today] = (dVisits[today] || 0) + 1;
      doc.daily_visits = dVisits;
    } else if (ANALYTICS_PRODUCT_TYPES.has(type)) {
      const productId = String(body.productId || '');
      if (!/^[a-f0-9]{24}$/.test(productId)) return res.status(400).json({ message: 'invalid productId' });
      const productTitle = sanitizePlainText(body.productTitle, 200);
      const currentMap = { ...(doc[type] || {}) };
      if (!currentMap[productId] && Object.keys(currentMap).length >= MAX_ANALYTICS_KEYS) return res.json({ success: true, ignored: true });
      if (!currentMap[productId]) currentMap[productId] = { count: 0, title: productTitle || 'Unknown' };
      currentMap[productId].count++;
      currentMap[productId].title = productTitle || currentMap[productId].title;
      currentMap[productId].lastDate = new Date().toISOString();
      doc[type] = currentMap;
    } else {
      return res.status(400).json({ message: 'invalid type' });
    }
    doc.markModified('views'); doc.markModified('cart_adds'); doc.markModified('whatsapp_orders'); doc.markModified('page_visits'); doc.markModified('daily_visits');
    await doc.save();
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: 'خطأ في تسجيل الإحصائية' });
  }
});

app.post('/api/analytics/reset', requireAdminAuth, requirePermission('view_reports'), async (req, res) => {
  try {
    let doc = await Analytics.findOne({ key: 'main' });
    if (doc) {
      doc.views = {};
      doc.cart_adds = {};
      doc.whatsapp_orders = {};
      doc.page_visits = {};
      doc.total_visits = 0;
      doc.daily_visits = {};
      doc.markModified('views');
      doc.markModified('cart_adds');
      doc.markModified('whatsapp_orders');
      doc.markModified('page_visits');
      doc.markModified('daily_visits');
      await doc.save();
    }
    res.json({ success: true, message: 'تم تصفير الإحصائيات' });
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'خطأ في تصفير الإحصائيات' }));
  }
});

app.post('/api/analytics/visitor', publicWriteLimiter, async (req, res) => {
  try {
    await ensureDBConnection(); const body = cleanVisitorBody(req.body || {}); const visitorId = sanitizePlainText(body.visitorId, 120); const sessionId = sanitizePlainText(body.sessionId, 140);
    if (!visitorId || !sessionId) return res.status(400).json({ message: 'visitorId and sessionId required' });
    const rawIp = getClientIp(req); const geo = readGeoFromRequest(req); const attr = classifyTrafficSource(body); const now = new Date();
    const referrer = body.referrer; const landingPage = body.landingPage;
    const visitor = await Visitor.findOne({ visitorId }); const sessionExists = await VisitorSession.exists({ sessionId }); const isNew = !visitor;
    const update = { ip: rawIp, location: geo.location || sanitizePlainText(body.location,120), country: geo.country, city: geo.city, device: sanitizePlainText(body.device,140), deviceType: sanitizePlainText(body.deviceType,40), browser: sanitizePlainText(body.browser,60), os: sanitizePlainText(body.os,60), language: sanitizePlainText(body.language,30), screen: sanitizePlainText(body.screen,40), timezone: sanitizePlainText(body.timezone,80), referrer, utmSource: sanitizePlainText(body.utmSource,80), utmMedium: sanitizePlainText(body.utmMedium,80), utmCampaign: sanitizePlainText(body.utmCampaign,120), utmContent: sanitizePlainText(body.utmContent,120), utmTerm: sanitizePlainText(body.utmTerm,120), shareSource: sanitizePlainText(body.shareSource,50), source: attr.source, medium: attr.medium, lastLandingPage: landingPage, lastPage: body.page || landingPage, lastSeenAt: now, timestamp: now, visitCount: Number(visitor?.visitCount || 0) + 1 };
    if (isNew) Object.assign(update,{ firstSource: attr.source, firstReferrer: referrer, firstLandingPage: landingPage, firstSeenAt: now, sessionCount: 1 }); else if (!sessionExists) update.sessionCount = Number(visitor.sessionCount || 0) + 1;
    await Visitor.findOneAndUpdate({ visitorId }, { $set: update }, { upsert: true, new: true, setDefaultsOnInsert: true });
    await VisitorSession.findOneAndUpdate({ sessionId }, { $setOnInsert: { sessionId, visitorId, startedAt: now, entryPage: landingPage, source: attr.source, medium: attr.medium, referrer, utmSource: body.utmSource || '', utmMedium: body.utmMedium || '', utmCampaign: body.utmCampaign || '', utmContent: body.utmContent || '', utmTerm: body.utmTerm || '', shareSource: body.shareSource || '', ip: rawIp, location: geo.location || '', country: geo.country, city: geo.city, device: body.device || '', deviceType: body.deviceType || '', browser: body.browser || '', os: body.os || '', language: body.language || '', screen: body.screen || '', timezone: body.timezone || '' }, $set: { exitPage: body.page || landingPage, lastSeenAt: now }, ...(sessionExists ? { $inc: { pageCount: 1 } } : {}) }, { upsert: true, new: true });
    res.json({ success: true, source: attr.source, medium: attr.medium });
  } catch (err) { res.status(500).json({ message: 'Error tracking visitor' }); }
});

app.post('/api/analytics/session-ping', publicWriteLimiter, async (req,res)=>{
  try{
    await ensureDBConnection();const visitorId=sanitizePlainText(req.body?.visitorId,120),sessionId=sanitizePlainText(req.body?.sessionId,140);if(!visitorId||!sessionId)return res.status(400).json({message:'missing session'});
    const now=new Date();const page=sanitizePlainText(req.body?.page,500);const delta=Math.max(0,Math.min(60,Number(req.body?.activeSecondsDelta)||0));
    await Promise.all([Visitor.updateOne({visitorId},{$set:{lastSeenAt:now,lastPage:page||undefined}}),VisitorSession.updateOne({sessionId,visitorId},{$set:{lastSeenAt:now,exitPage:page||undefined},$inc:{activeSeconds:delta}})]);
    res.json({success:true});
  }catch(err){res.status(500).json({message:'ping failed'});}
});

app.get('/api/analytics/visitors', requireAdminAuth, requirePermission('view_reports'), async (req, res) => {
  try {
    await ensureDBConnection();
    const limit=Math.max(1,Math.min(500,parseInt(req.query.limit)||25));
    const page=Math.max(1,parseInt(req.query.page)||1); const skip=(page-1)*limit; const q={};
    if(req.query.source) q.source=sanitizePlainText(req.query.source,80);
    const from=parseOptionalDate(req.query.from), to=parseOptionalDate(req.query.to);
    if(from || to){q.lastSeenAt={};if(from)q.lastSeenAt.$gte=from;if(to){const end=new Date(to);if(String(req.query.to||'').length<=10)end.setHours(23,59,59,999);q.lastSeenAt.$lte=end;}}
    const [visitors,uniqueCount,sourceAgg]=await Promise.all([
      Visitor.find(q).sort({lastSeenAt:-1,timestamp:-1}).skip(skip).limit(limit).lean(),
      Visitor.countDocuments(q),
      Visitor.aggregate([{ $match:q },{ $group:{_id:'$source',count:{$sum:1}}},{ $sort:{count:-1}},{ $limit:30}])
    ]);
    res.json({visitors,uniqueCount,page,limit,pages:Math.max(1,Math.ceil(uniqueCount/limit)),sources:sourceAgg.map(x=>({source:x._id||'Direct',count:x.count}))});
  } catch(err){(console.error('[route-error]', err), res.status(500).json({ message: 'Error fetching visitors' }));}
});
app.get('/api/analytics/sessions', requireAdminAuth, requirePermission('view_reports'), async (req,res)=>{
  try{
    await ensureDBConnection();const limit=Math.max(1,Math.min(1000,parseInt(req.query.limit)||25));const page=Math.max(1,parseInt(req.query.page)||1);const skip=(page-1)*limit;const q={};
    if(req.query.visitorId)q.visitorId=sanitizePlainText(req.query.visitorId,120);if(req.query.source)q.source=sanitizePlainText(req.query.source,80);
    const from=parseOptionalDate(req.query.from),to=parseOptionalDate(req.query.to);if(from||to){q.startedAt={};if(from)q.startedAt.$gte=from;if(to){const end=new Date(to);if(String(req.query.to||'').length<=10)end.setHours(23,59,59,999);q.startedAt.$lte=end;}}
    const [sessions,total]=await Promise.all([VisitorSession.find(q).sort({startedAt:-1}).skip(skip).limit(limit).lean(),VisitorSession.countDocuments(q)]);
    res.json({sessions,total,page,limit,pages:Math.max(1,Math.ceil(total/limit))});
  }catch(err){(console.error('[route-error]', err), res.status(500).json({ message: 'Error fetching sessions' }));}
});

// V9 — detailed visitor journey for authorized admins only.
app.get('/api/admin/visitors/:visitorId/journey', requireAdminAuth, requirePermission('view_visitor_details'), async(req,res)=>{
  try{
    await ensureDBConnection();
    const visitorId=sanitizePlainText(req.params.visitorId,120);
    const visitor=await Visitor.findOne({visitorId}).lean();
    if(!visitor)return res.status(404).json({message:'الزائر غير موجود'});
    const [sessions,events,orders,carts]=await Promise.all([
      VisitorSession.find({visitorId}).sort({startedAt:-1}).limit(30).lean(),
      VisitorEvent.find({visitorId}).sort({createdAt:-1}).limit(250).lean(),
      Order.find({visitorId}).sort({createdAt:-1}).limit(50).select('orderNumber customerName customerPhone total status createdAt items shippingAmount discountAmount').lean(),
      AbandonedCart.find({visitorId}).sort({lastSeenAt:-1}).limit(30).lean()
    ]);
    res.json({visitor,sessions,events,orders,carts});
  }catch(err){res.status(500).json({message:'تعذر تحميل رحلة الزائر'});}
});

// --- الـ API Routes الخاصة بمديري النظام (Admin Auth) ---


// --- Admin Operations Center (Dashboard / Orders / Media) ---
app.get('/api/admin/dashboard', requireAdminAuth, requirePermission('view_reports'), async (req, res) => {
  try {
    await ensureDBConnection();
    const now = new Date();
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);
    const settings = await getOrCreateSettings();
    const lowStockThreshold = Math.max(1, Math.min(99, Number(settings.lowStockThreshold || 3)));
    const healthFlat = applyOccasionOverlay(settings.toObject ? settings.toObject() : { ...settings });

    const [
      totalProducts, visibleProducts, hiddenProducts, outOfStock, lowStock,
      missingImages, totalOrders, pendingOrders, processingOrders, completedOrders,
      cancelledOrders, todayOrders, todaySalesAgg, recentOrders, recentLogs
    ] = await Promise.all([
      Product.countDocuments(),
      Product.countDocuments({ isHidden: { $ne: true } }),
      Product.countDocuments({ isHidden: true }),
      Product.countDocuments({ stockQuantity: { $lte: 0 } }),
      Product.countDocuments({ stockQuantity: { $gt: 0, $lte: lowStockThreshold } }),
      Product.countDocuments({ $or: [
        { image: { $exists: false } }, { image: null }, { image: '' },
        { image: { $regex: /placehold\.co|no-image|No\+Image/i } }
      ]}),
      Order.countDocuments(),
      Order.countDocuments({ status: 'pending' }),
      Order.countDocuments({ status: { $in: ['received_by_pos', 'confirmed', 'processing'] } }),
      Order.countDocuments({ status: 'completed' }),
      Order.countDocuments({ status: 'cancelled' }),
      Order.countDocuments({ createdAt: { $gte: todayStart } }),
      Order.aggregate([
        { $match: { createdAt: { $gte: todayStart }, posInvoiceId: { $exists: true, $nin: ['', null] }, status: { $ne: 'cancelled' } } },
        { $group: { _id: null, total: { $sum: '$total' } } }
      ]),
      Order.find().select('orderNumber customerName total status paymentStatus posInvoiceId createdAt').sort({ createdAt: -1 }).limit(6).lean(),
      ActivityLog.find().sort({ timestamp: -1 }).limit(6).lean()
    ]);

    const profitAgg = await Order.aggregate([
      { $match: { createdAt: { $gte: todayStart }, posInvoiceId: { $exists: true, $nin: ['', null] }, status: { $ne: 'cancelled' } } },
      { $unwind: '$items' },
      { $lookup: { from: 'products', localField: 'items.productId', foreignField: '_id', as: 'p' } },
      { $unwind: { path: '$p', preserveNullAndEmptyArrays: true } },
      { $group: { _id: null,
        grossProfit: { $sum: { $cond: [ { $gt: [ { $ifNull: ['$p.costPrice', 0] }, 0 ] }, { $multiply: ['$items.quantity', { $subtract: ['$items.price', '$p.costPrice'] }] }, 0 ] } },
        costedItems: { $sum: { $cond: [ { $gt: [ { $ifNull: ['$p.costPrice', 0] }, 0 ] }, 1, 0 ] } }
      } }
    ]);
    const costedItems = Number(profitAgg?.[0]?.costedItems || 0);
    res.json({
      generatedAt: now.toISOString(),
      products: { total: totalProducts, visible: visibleProducts, hidden: hiddenProducts, outOfStock, lowStock, missingImages },
      orders: { total: totalOrders, pending: pendingOrders, processing: processingOrders, completed: completedOrders, cancelled: cancelledOrders, today: todayOrders, todaySales: Number(todaySalesAgg?.[0]?.total || 0), todayGrossProfit: costedItems ? Math.round(Number(profitAgg?.[0]?.grossProfit || 0)*100)/100 : null, costDataAvailable: costedItems > 0 },
      recentOrders,
      recentLogs,
      health: {
        database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
        cloudinaryConfigured: Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET),
        posConfigured: Boolean(String(settings.posApiKey || process.env.POS_API_KEY || '').trim()),
        pushConfigured: pushConfigured(),
        pushEnabled: Boolean(settings.pushEnabled),
        promoBannerEnabled: Boolean(healthFlat.promoBannerEnabled),
        promoBannerActive: Boolean(healthFlat.promoBannerEnabled && isWindowActive(healthFlat.promoBannerStartsAt, healthFlat.promoBannerEndsAt)),
        seasonalEffectEnabled: Boolean(healthFlat.seasonalEffectEnabled && healthFlat.seasonalEffect !== 'off'),
        seasonalEffectActive: Boolean(healthFlat.seasonalEffectEnabled && healthFlat.seasonalEffect !== 'off' && isWindowActive(healthFlat.seasonalEffectStartsAt, healthFlat.seasonalEffectEndsAt)),
        lowStockThreshold
      }
    });
  } catch (err) {
    console.error('ADMIN DASHBOARD ERROR:', err);
    (console.error('[route-error]', err), res.status(500).json({ message: 'تعذر تحميل لوحة المتابعة' }));
  }
});


// V10.6 — Sales intelligence. Website requests never count as sales.
app.get('/api/admin/dashboard/insights', requireAdminAuth, requirePermission('view_reports'), async (req,res)=>{
  try {
    await ensureDBConnection();
    const days=[7,14,30].includes(Number(req.query.days))?Number(req.query.days):7;
    const now=new Date();
    const dayMs=86400000;
    const start=new Date(now.getTime()-(days+1)*dayMs); // inclusive fetch window around Cairo midnight
    const cairoDateKey = date => {
      const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
      return `${parts.year}-${parts.month}-${parts.day}`;
    };
    const firstDayKey=cairoDateKey(new Date(now.getTime()-(days-1)*dayMs));
    const periodCondition={$gte:[{$dateToString:{format:'%Y-%m-%d',date:'$createdAt',timezone:'Africa/Cairo'}},firstDayKey]};
    // POS invoice creation date is authoritative for revenue timing (not website request time).
    // Older integrated orders without invoiceCreatedAt fall back to createdAt.
    const invoiced={ posInvoiceId:{$exists:true,$nin:['',null]},status:{$ne:'cancelled'} };
    const invoiceDateMatch={reportDate:{$gte:start},$expr:{$gte:[{$dateToString:{format:'%Y-%m-%d',date:'$reportDate',timezone:'Africa/Cairo'}},firstDayKey]}};
    const [dailySales,dailyRequests,topProducts]=await Promise.all([
      Order.aggregate([
        {$match:invoiced},{$addFields:{reportDate:{$ifNull:['$invoiceCreatedAt','$createdAt']}}},{$match:invoiceDateMatch},
        {$group:{_id:{$dateToString:{format:'%Y-%m-%d',date:'$reportDate',timezone:'Africa/Cairo'}},sales:{$sum:'$total'},invoices:{$sum:1}}},
        {$sort:{_id:1}}
      ]),
      Order.aggregate([
        {$match:{createdAt:{$gte:start},$expr:periodCondition}},
        {$group:{_id:{$dateToString:{format:'%Y-%m-%d',date:'$createdAt',timezone:'Africa/Cairo'}},requests:{$sum:1}}}
      ]),
      Order.aggregate([
        {$match:invoiced},{$addFields:{reportDate:{$ifNull:['$invoiceCreatedAt','$createdAt']}}},{$match:invoiceDateMatch},{$unwind:'$items'},
        {$group:{_id:{$ifNull:['$items.productId','$items.title']},title:{$first:'$items.title'},quantity:{$sum:'$items.quantity'},revenue:{$sum:{$multiply:['$items.quantity','$items.price']}}}},
        {$sort:{quantity:-1,revenue:-1}},{$limit:6}
      ])
    ]);
    const salesByDay=new Map(dailySales.map(x=>[x._id,x]));
    const requestsByDay=new Map(dailyRequests.map(x=>[x._id,x]));
    const cairoDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'});
    const daysArray=[];
    for(let offset=days-1;offset>=0;offset--){
      const date=new Date(now.getTime()-offset*dayMs);
      // formatToParts avoids locale-dependent order and daylight-saving assumptions.
      const parts=Object.fromEntries(cairoDay.formatToParts(date).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
      const key=`${parts.year}-${parts.month}-${parts.day}`;
      const sal=salesByDay.get(key),reqs=requestsByDay.get(key);
      daysArray.push({date:key,confirmedRevenue:Number(sal?.sales||0),confirmedInvoices:Number(sal?.invoices||0),websiteRequests:Number(reqs?.requests||0)});
    }
    const gross=daysArray.reduce((a,d)=>a+d.confirmedRevenue,0), count=daysArray.reduce((a,d)=>a+d.confirmedInvoices,0);
    res.setHeader('Cache-Control','no-store');
    res.json({days,period:daysArray,summary:{posRevenue:Math.round(gross*100)/100,posInvoices:count,requests:daysArray.reduce((a,d)=>a+d.websiteRequests,0),averageInvoice:count?Math.round(gross/count*100)/100:0},topProducts:topProducts.map(p=>({title:String(p.title||'منتج'),quantity:Number(p.quantity)||0,revenue:Math.round(Number(p.revenue||0)*100)/100}))});
  }catch(e){console.error('DASH INSIGHTS',e);res.status(500).json({message:'تعذر تحميل تحليل المبيعات'});}
});

app.get('/api/admin/orders', requireAdminAuth, requirePermission('manage_orders'), async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(10, parseInt(req.query.limit, 10) || 25));
    const status = String(req.query.status || '').trim();
    const search = String(req.query.search || '').trim();
    const filter = {};
    const validStatuses = ['pending', 'received_by_pos', 'confirmed', 'processing', 'out_for_delivery', 'completed', 'cancelled'];
    if (status && validStatuses.includes(status)) filter.status = status;
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp(escaped, 'i');
      filter.$or = [
        { orderNumber: rx }, { customerName: rx }, { customerPhone: rx },
        { customerAddress: rx }, { 'items.title': rx }, { 'items.sku': rx }
      ];
    }
    const [orders, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Order.countDocuments(filter)
    ]);
    res.json({ orders, total, page, pages: Math.max(1, Math.ceil(total / limit)), limit });
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'تعذر تحميل الطلبات' }));
  }
});

app.put('/api/admin/orders/:orderId/status', requireAdminAuth, requirePermission('manage_orders'), async (req, res) => {
  try {
    const validStatuses = ['pending', 'received_by_pos', 'confirmed', 'processing', 'out_for_delivery', 'completed', 'cancelled'];
    const status = String(req.body.status || '').trim();
    if (!validStatuses.includes(status)) return res.status(400).json({ message: 'حالة الطلب غير صالحة' });
    const order = await Order.findById(req.params.orderId);
    if (!order) return res.status(404).json({ message: 'الطلب غير موجود' });
    const previousStatus = order.status;
    const hasPosInvoice = Boolean(String(order.posInvoiceId || '').trim());
    if (['confirmed','processing','out_for_delivery','completed'].includes(status) && !hasPosInvoice) {
      return res.status(409).json({ message: 'لا يمكن اعتبار الطلب بيعاً أو تجهيزه قبل إنشاء فاتورة فعلية من Technology POS' });
    }
    if (hasPosInvoice && ['pending','received_by_pos','cancelled'].includes(status)) {
      return res.status(409).json({ message: 'بعد إصدار فاتورة البيع، الإلغاء أو الرجوع يجب أن يتم من Technology POS حتى تظل حركة المخزون والحسابات صحيحة' });
    }
    order.status = status;
    order.stockReservationStatus = 'none';
    order.statusHistory = Array.isArray(order.statusHistory) ? order.statusHistory : [];
    order.statusHistory.push({ status, at: new Date(), note: sanitizePlainText(req.body?.note, 200) });
    await order.save();
    await logActivity('تحديث طلب', `تم تغيير حالة الطلب ${order.orderNumber} من ${previousStatus} إلى ${status}`, req.adminUser.username);
    res.json({ success: true, order });
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'تعذر تحديث حالة الطلب' }));
  }
});


app.put('/api/admin/orders/:orderId/shipping', requireAdminAuth, requirePermission('manage_orders'), async(req,res)=>{
  try{
    const order=await Order.findById(req.params.orderId); if(!order)return res.status(404).json({message:'الطلب غير موجود'});
    order.shippingCarrier=sanitizePlainText(req.body?.shippingCarrier,100); order.trackingNumber=sanitizePlainText(req.body?.trackingNumber,120);
    const rawUrl=String(req.body?.trackingUrl||'').trim(); order.trackingUrl=/^https?:\/\//i.test(rawUrl)?rawUrl.slice(0,800):'';
    order.estimatedDeliveryAt=parseOptionalDate(req.body?.estimatedDeliveryAt)||undefined;
    order.statusHistory=Array.isArray(order.statusHistory)?order.statusHistory:[]; order.statusHistory.push({status:order.status,at:new Date(),note:'تم تحديث بيانات الشحن'});
    await order.save(); await logActivity('تحديث بيانات الشحن',`${order.orderNumber} — ${order.shippingCarrier||'بدون شركة'} — ${order.trackingNumber||'بدون رقم تتبع'}`,req.adminUser.username);
    res.json({success:true,order});
  }catch(err){res.status(500).json({message:'تعذر تحديث بيانات الشحن'});}
});

app.get('/api/admin/notifications', requireAdminAuth, async(req,res)=>{
  try{
    const settings=await getOrCreateSettings(); const low=Math.max(0,Number(settings.lowStockThreshold)||3); const since=new Date(Date.now()-24*60*60*1000);
    const [newOrders,pendingReviews,pendingReturns,lowStock,failedBackup,newMaintenance]=await Promise.all([
      Order.countDocuments({status:'pending'}),Review.countDocuments({$or:[{status:'pending'},{status:{$exists:false},approved:false}]}),ReturnRequest.countDocuments({status:'pending'}),Product.countDocuments({isHidden:{$ne:true},stockQuantity:{$gt:0,$lte:low}}),BackupRecord.findOne({status:'failed',createdAt:{$gte:since}}).sort({createdAt:-1}).lean(),
      (hasAllPermission(req.adminUser)||permsOf(req.adminUser).includes('manage_orders'))?MaintenanceRequest.countDocuments({status:'new'}):0
    ]);
    const items=[];
    if(newOrders)items.push({type:'orders',icon:'receipt_long',title:`${newOrders} طلب جديد`,text:'طلبات من الموقع تنتظر إنشاء فاتورة البيع داخل Technology POS',tab:'orders',count:newOrders,priority:'high'});
    if(newMaintenance)items.push({type:'maintenance',icon:'home_repair_service',title:`${newMaintenance} طلب صيانة جديد`,text:'طلبات صيانة من العملاء تنتظر المتابعة',tab:'maintenance',count:newMaintenance,priority:'high'});
    if(pendingReviews)items.push({type:'reviews',icon:'reviews',title:`${pendingReviews} تقييم بانتظار المراجعة`,text:'راجع آراء العملاء قبل نشرها',tab:'reviews',count:pendingReviews,priority:'medium'});
    if(pendingReturns)items.push({type:'returns',icon:'assignment_return',title:`${pendingReturns} طلب استبدال أو استرجاع`,text:'طلبات ما بعد البيع تحتاج إجراء',tab:'returns',count:pendingReturns,priority:'high'});
    if(lowStock)items.push({type:'stock',icon:'inventory_2',title:`${lowStock} منتج منخفض المخزون`,text:`الكمية أقل من أو تساوي ${low}`,tab:'products',filter:'low_stock',count:lowStock,priority:'medium'});
    if(failedBackup)items.push({type:'backup',icon:'cloud_off',title:'آخر نسخة احتياطية فشلت',text:new Date(failedBackup.createdAt).toLocaleString('ar-EG'),tab:'system',count:1,priority:'high'});
    res.json({count:items.length,actionCount:items.reduce((a,x)=>a+Number(x.count||1),0),items,generatedAt:new Date().toISOString()});
  }catch(err){res.status(500).json({message:'تعذر تحميل التنبيهات'});}
});

app.get('/api/admin/customers', requireAdminAuth, requirePermission('manage_orders'), async(req,res)=>{
  try{
    const page=Math.max(1,parseInt(req.query.page)||1),limit=Math.min(100,Math.max(10,parseInt(req.query.limit)||25)),search=sanitizePlainText(req.query.search,100);
    const match=search?{$or:[{customerName:{$regex:escapeRegexLiteral(search),$options:'i'}},{customerPhone:{$regex:escapeRegexLiteral(search),$options:'i'}},{orderNumber:{$regex:escapeRegexLiteral(search),$options:'i'}}]}:{};
    const pipeline=[{$match:match},{$sort:{createdAt:-1}},{$group:{_id:'$customerPhone',name:{$first:'$customerName'},phone:{$first:'$customerPhone'},orders:{$sum:1},revenue:{$sum:{$cond:[{$and:[{$ne:['$status','cancelled']},{$ne:[{$ifNull:['$posInvoiceId','']},'']}]},'$total',0]}},lastOrderAt:{$max:'$createdAt'},lastOrderNumber:{$first:'$orderNumber'},returns:{$sum:0}}},{$sort:{revenue:-1,lastOrderAt:-1}}];
    const rows=await Order.aggregate([...pipeline,{$skip:(page-1)*limit},{$limit:limit}]); const countArr=await Order.aggregate([...pipeline,{$count:'n'}]); const total=countArr[0]?.n||0;
    res.json({customers:rows,total,page,pages:Math.max(1,Math.ceil(total/limit)),limit});
  }catch(err){res.status(500).json({message:'تعذر تحميل العملاء'});}
});
app.get('/api/admin/customers/:phone', requireAdminAuth, requirePermission('manage_orders'), async(req,res)=>{
  try{const phone=normalizePhoneNumber(req.params.phone);const orders=await Order.find({customerPhone:phone}).sort({createdAt:-1}).limit(100).lean();if(!orders.length)return res.status(404).json({message:'العميل غير موجود'});const returns=await ReturnRequest.find({customerPhone:phone}).sort({createdAt:-1}).limit(100).lean();const revenue=orders.filter(o=>o.status!=='cancelled'&&String(o.posInvoiceId||'').trim()).reduce((a,o)=>a+Number(o.total||0),0);res.json({name:orders[0].customerName,phone,orders,revenue,returns});}catch(err){res.status(500).json({message:'تعذر تحميل ملف العميل'});}
});

// Merchandising-only writes: never touch POS inventory, prices, or order status.
app.post('/api/admin/merchandising/priority', requireAdminAuth, requirePermission('edit_product'), async (req, res) => {
  try {
    await ensureDBConnection();
    const updates = req.body?.updates;
    if (!Array.isArray(updates) || !updates.length || updates.length > 100) {
      return res.status(400).json({ message: 'أرسل من 1 إلى 100 منتج في العملية الواحدة' });
    }
    const seen = new Set();
    for (const item of updates) {
      if (!item || !mongoose.isValidObjectId(item.id) || seen.has(String(item.id)) ||
          !Number.isInteger(item.priority) || item.priority < 0 || item.priority > 100 ||
          !['hero', 'normal', 'accessory'].includes(item.tier) || typeof item.featured !== 'boolean') {
        return res.status(400).json({ message: 'بيانات ترتيب غير صحيحة؛ راجع الأولوية والمستوى والتكرار' });
      }
      seen.add(String(item.id));
    }
    const ids = updates.map(item => item.id);
    const count = await Product.countDocuments({ _id: { $in: ids } });
    if (count !== updates.length) return res.status(404).json({ message: 'أحد المنتجات لم يعد موجودًا؛ حدّث القائمة' });
    const operations = updates.map(item => ({ updateOne: {
      filter: { _id: item.id },
      update: { $set: { merchPriority: item.priority, merchTier: item.tier, isFeatured: item.featured } }
    } }));
    const result = await Product.bulkWrite(operations, { ordered: true });
    await logActivity('إدارة ظهور المنتجات', `تم تغيير أولوية ظهور ${updates.length} منتج`, req.adminUser.username);
    res.json({ success: true, modified: result.modifiedCount || 0 });
  } catch (err) {
    console.error('Merchandising priority update:', err);
    res.status(500).json({ message: 'تعذر حفظ ترتيب المنتجات' });
  }
});

app.post('/api/admin/products/bulk-action', requireAdminAuth, requirePermission('edit_product'), async(req,res)=>{
  try{const ids=(Array.isArray(req.body?.ids)?req.body.ids:[]).filter(x=>mongoose.Types.ObjectId.isValid(x)).slice(0,500);if(!ids.length)return res.status(400).json({message:'اختر منتجاً واحداً على الأقل'});const action=String(req.body?.action||'');let result;
    if(action==='hide'||action==='show')result=await Product.updateMany({_id:{$in:ids}},{$set:{isHidden:action==='hide',visibilityManuallySet:true}});
    else if(action==='featured'||action==='unfeatured')result=await Product.updateMany({_id:{$in:ids}},{$set:{isFeatured:action==='featured'}});
    else if(action==='category'){const category=sanitizePlainText(req.body?.category,100);if(!category)return res.status(400).json({message:'اسم القسم مطلوب'});result=await Product.updateMany({_id:{$in:ids}},{$set:{category}});}
    else if(action==='price_percent'){const pct=Math.max(-90,Math.min(500,Number(req.body?.value)||0));const docs=await Product.find({_id:{$in:ids}}).select('_id price');const ops=docs.map(x=>({updateOne:{filter:{_id:x._id},update:{$set:{price:Math.max(0,Math.round(Number(x.price||0)*(1+pct/100)*100)/100)}}}}));result=ops.length?await Product.bulkWrite(ops):{modifiedCount:0};}
    else return res.status(400).json({message:'الإجراء غير مدعوم'});
    await logActivity('تعديل جماعي للمنتجات',`${action} — ${ids.length} منتج`,req.adminUser.username);res.json({success:true,modified:result.modifiedCount||0});
  }catch(err){res.status(500).json({message:'تعذر تنفيذ الإجراء الجماعي'});}
});

// V10.9 — dedicated, paginated missing-image queue. Never changes other product fields.
// ---- Site offers: pick products, set a percentage or a fixed price, set an end date ----
app.get('/api/admin/offers', requireAdminAuth, requirePermission('edit_product'), async (req, res) => {
  try {
    await ensureDBConnection();
    const rows = await Product.find({}).select('title category price offerPrice discountExpiresAt image isHidden').sort({ createdAt: -1 }).lean();
    const now = Date.now();
    const products = rows.map(p => ({
      _id: String(p._id), title: p.title, category: p.category,
      price: Number(p.price) || 0, offerPrice: Number(p.offerPrice) || 0,
      discountExpiresAt: p.discountExpiresAt || null, status: offerStatus(p, now)
    }));
    const offers = products.filter(p => p.offerPrice > 0);
    res.set('Cache-Control', 'no-store').json({
      products, offers,
      live: offers.filter(o => o.status === 'live' || o.status === 'no_end').length,
      suspended: offers.filter(o => o.status === 'suspended').length,
      expired: offers.filter(o => o.status === 'expired').length
    });
  } catch (err) { (console.error('[route-error]', err), res.status(500).json({ message: 'تعذر تحميل العروض' })); }
});

app.post('/api/admin/offers', requireAdminAuth, requirePermission('edit_product'), async (req, res) => {
  try {
    await ensureDBConnection();
    const updates = Array.isArray(req.body?.updates) ? req.body.updates.slice(0, 200) : [];
    if (!updates.length) return res.status(400).json({ message: 'اختر منتجاً واحداً على الأقل' });
    const ids = updates.map(u => String((u && u.id) || '')).filter(id => /^[a-f0-9]{24}$/i.test(id));
    const rows = await Product.find({ _id: { $in: ids } }).select('title price offerPrice discountExpiresAt').lean();
    const byId = new Map(rows.map(r => [String(r._id), r]));
    const ops = [], errors = [];
    const now = Date.now();
    for (const update of updates) {
      const id = String((update && update.id) || '');
      const product = byId.get(id);
      if (!product) { errors.push({ id, message: 'المنتج غير موجود' }); continue; }
      const mode = ['percent', 'fixed', 'clear'].includes(update.mode) ? update.mode : 'percent';
      if (mode === 'clear') {
        // Stopping an offer never touches price: it only clears the two site-owned fields.
        ops.push({ updateOne: { filter: { _id: product._id, price: product.price }, update: { $set: { offerPrice: null, discountExpiresAt: null } } } });
        continue;
      }
      const price = Number(product.price) || 0;
      if (!(price > 0)) { errors.push({ id, title: product.title, message: 'سعر المنتج غير صالح' }); continue; }
      let offerPrice;
      if (mode === 'percent') {
        const percent = Number(update.value);
        if (!(percent > 0 && percent < 100)) { errors.push({ id, title: product.title, message: 'النسبة لازم تكون بين 1 و99' }); continue; }
        offerPrice = Math.round(price * (1 - percent / 100) * 100) / 100;
      } else {
        offerPrice = Math.round(Number(update.value) * 100) / 100;
        if (!(offerPrice > 0)) { errors.push({ id, title: product.title, message: 'سعر العرض غير صالح' }); continue; }
      }
      if (!(offerPrice < price)) { errors.push({ id, title: product.title, message: 'سعر العرض لازم يكون أقل من سعر المنتج' }); continue; }
      let ends = null;
      if (update.endsAt) {
        ends = new Date(update.endsAt);
        if (!Number.isFinite(ends.getTime())) { errors.push({ id, title: product.title, message: 'تاريخ النهاية غير صالح' }); continue; }
        if (ends.getTime() <= now) { errors.push({ id, title: product.title, message: 'تاريخ النهاية لازم يكون في المستقبل' }); continue; }
      }
      // The filter repeats the price we read, so an offer is never written against a price the
      // POS changed in the meantime.
      ops.push({ updateOne: { filter: { _id: product._id, price: product.price }, update: { $set: { offerPrice, discountExpiresAt: ends } } } });
    }
    let modified = 0;
    if (ops.length) { const result = await Product.bulkWrite(ops); modified = result.modifiedCount; }
    await logActivity('عروض الموقع', `تم تحديث عروض ${modified} منتج`, req.adminUser.username);
    res.set('Cache-Control', 'no-store').json({ success: true, modified, skipped: ops.length - modified, errors });
  } catch (err) { (console.error('[route-error]', err), res.status(500).json({ message: 'تعذر حفظ العروض' })); }
});

app.get('/api/admin/products/missing-images', requireAdminAuth, requirePermission('edit_product'), async (req, res) => {
  try {
    await ensureDBConnection();
    const settings = await getOrCreateSettings();
    const filter = buildMissingProductImageFilter(settings.defaultProductImage);
    const query = String(req.query.q || '').trim().slice(0, 100);
    const category = String(req.query.category || '').trim().slice(0, 100);
    const visibility = String(req.query.visibility || '').trim();
    if (query) {
      const re = new RegExp(escapeMongoRegex(query), 'i');
      filter.$and = [{ $or: [{ title: re }, { sku: re }, { publicBrand: re }] }];
    }
    if (category) filter.category = category;
    if (visibility === 'visible') filter.isHidden = { $ne: true };
    if (visibility === 'hidden') filter.isHidden = true;

    const limit = Math.min(40, pageNumber(req.query.limit, 20, 40));
    const page = pageNumber(req.query.page);
    const sortType = String(req.query.sort || 'value');
    const sort = sortType === 'newest' ? { createdAt: -1, _id: -1 } :
      sortType === 'name' ? { title: 1, _id: 1 } : { price: -1, createdAt: -1, _id: -1 };
    const [count, products] = await Promise.all([
      Product.countDocuments(filter),
      Product.find(filter).select('_id title sku category price publicBrand isHidden image createdAt')
        .sort(sort).skip((page - 1) * limit).limit(limit).lean()
    ]);
    const totalMissing = (query || category || visibility)
      ? await Product.countDocuments(buildMissingProductImageFilter(settings.defaultProductImage))
      : count;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ items: products, count, totalMissing, page, limit, pages: Math.max(1, Math.ceil(count / limit)) });
  } catch (err) {
    console.error('Missing images list error:', err);
    res.status(500).json({ message: 'تعذر تحميل المنتجات بدون صور' });
  }
});

// V10.9 — lightweight main-image upload, guarded against accidentally replacing existing images.
app.put('/api/admin/products/:id/missing-image', requireAdminAuth, requirePermission('edit_product'), async (req, res) => {
  let uploadedPublicId = '';
  let savedToDb = false;
  try {
    await ensureDBConnection();
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'معرّف المنتج غير صالح' });
    const incomingFiles = req.files?.image
      ? (Array.isArray(req.files.image) ? req.files.image : [req.files.image])
      : (req.files?.images ? (Array.isArray(req.files.images) ? req.files.images : [req.files.images]) : []);
    if (!incomingFiles.length) {
      return res.status(400).json({ message: 'اختر صورة واحدة على الأقل للمنتج' });
    }
    const [file] = validateImageFiles(incomingFiles);
    const settings = await getOrCreateSettings();
    const existing = await Product.findById(req.params.id).select('_id title image imagePublicId additionalImages').lean();
    if (!existing) return res.status(404).json({ message: 'المنتج غير موجود' });
    // slot=auto is what the multi-file queue uses: the first file fills the empty main image, and
    // every later file is appended to the gallery in the order it was picked. slot=main keeps the
    // original single-file behaviour and still refuses to overwrite an existing image.
    const slot = String(req.query.slot || 'main') === 'auto' ? 'auto' : 'main';
    const hasMainImage = !isMissingProductImage(existing.image, settings.defaultProductImage);
    if (slot === 'main' && hasMainImage) {
      return res.status(409).json({ message: 'المنتج لديه صورة بالفعل. استخدم تعديل المنتج لتغييرها.' });
    }
    const uploaded = await cloudinary.uploader.upload(file.tempFilePath, {
      folder: 'technology_store', format: 'webp', quality: 'auto:good',
      transformation: [{ width: 1600, height: 1600, crop: 'limit' }]
    });
    uploadedPublicId = uploaded.public_id;
    if (slot === 'auto' && hasMainImage) {
      // Append to the gallery, and never store the same picture twice.
      const gallery = Array.isArray(existing.additionalImages) ? existing.additionalImages : [];
      const already = gallery.some(a => a && (String(a.publicId || '') === uploaded.public_id || String(a.url || '') === uploaded.secure_url));
      if (already) {
        return res.setHeader('Cache-Control', 'no-store').json({ success: true, duplicate: true, slot: 'gallery', filename: file.name, product: existing });
      }
      const appended = await Product.findByIdAndUpdate(
        req.params.id,
        { $push: { additionalImages: { url: uploaded.secure_url, publicId: uploaded.public_id } } },
        { new: true, projection: { _id: 1, title: 1, image: 1, imagePublicId: 1, additionalImages: 1 } }
      ).lean();
      if (!appended) return res.status(409).json({ message: 'تم تعديل المنتج من مستخدم آخر. حدّث القائمة.' });
      savedToDb = true;
      await logActivity('إضافة صورة منتج', `تمت إضافة صورة إلى معرض المنتج: ${appended.title}`, req.adminUser.username);
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ success: true, slot: 'gallery', filename: file.name, product: appended });
    }
    const updated = await Product.findOneAndUpdate(
      { _id: req.params.id, ...buildMissingProductImageFilter(settings.defaultProductImage) },
      { $set: { image: uploaded.secure_url, imagePublicId: uploaded.public_id } },
      { new: true, projection: { _id: 1, title: 1, image: 1, imagePublicId: 1, additionalImages: 1 } }
    ).lean();
    if (!updated) return res.status(409).json({ message: 'تمت إضافة صورة لهذا المنتج من مستخدم آخر. حدّث القائمة.' });
    savedToDb = true;
    await logActivity('إضافة صورة منتج', `تم رفع الصورة الأساسية للمنتج: ${updated.title}`, req.adminUser.username);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, slot: 'main', filename: file.name, product: updated });
  } catch (err) {
    console.error('Missing product image upload error:', err);
    return res.status(err.statusCode || 500).json({ message: safeMsg(err, 'تعذر رفع صورة المنتج. جرّب مرة أخرى.') });
  } finally {
    // If the DB edit failed, clean the newly uploaded Cloudinary file so it does not leak storage.
    if (uploadedPublicId && !savedToDb) {
      try { await cloudinary.uploader.destroy(uploadedPublicId); } catch (cleanupErr) { console.error('Missing image cleanup:', cleanupErr.message); }
    }
  }
});

app.get('/api/admin/media', requireAdminAuth, requirePermission('manage_media'), async (req, res) => {
  try {
    const [products, settings] = await Promise.all([
      Product.find().select('title category image imagePublicId additionalImages createdAt').sort({ createdAt: -1 }).lean(),
      getOrCreateSettings()
    ]);
    const media = [];
    let missingProducts = 0;
    const seenUrls = new Set();
    let duplicateReferences = 0;

    const pushMedia = (entry) => {
      const url = String(entry.url || '').trim();
      if (!url || /placehold\.co|no-image|No\+Image/i.test(url)) return;
      const isCloudinary = /^https:\/\/res\.cloudinary\.com\//i.test(url);
      const extMatch = url.split('?')[0].match(/\.([a-z0-9]{2,5})$/i);
      const format = extMatch ? extMatch[1].toLowerCase() : (isCloudinary ? 'cloudinary' : 'unknown');
      const optimized = isCloudinary || /\.webp(?:$|\?)/i.test(url);
      if (seenUrls.has(url)) duplicateReferences++;
      seenUrls.add(url);
      media.push({ ...entry, url, isCloudinary, format, optimized });
    };

    for (const product of products) {
      const mainUrl = String(product.image || '').trim();
      if (!mainUrl || /placehold\.co|no-image|No\+Image/i.test(mainUrl)) missingProducts++;
      else pushMedia({ kind: 'product-main', productId: product._id, productTitle: product.title, category: product.category, url: mainUrl, publicId: product.imagePublicId || '' });
      for (const img of (product.additionalImages || [])) {
        pushMedia({ kind: 'product-extra', productId: product._id, productTitle: product.title, category: product.category, url: img.url, publicId: img.publicId || '' });
      }
    }
    pushMedia({ kind: 'store-logo', productTitle: 'لوجو المتجر', category: 'إعدادات', url: settings.storeLogo || '' });
    pushMedia({ kind: 'hero-dark', productTitle: 'بانر الوضع الغامق', category: 'إعدادات', url: settings.darkHeroImage || '' });
    pushMedia({ kind: 'hero-light', productTitle: 'بانر الوضع الفاتح', category: 'إعدادات', url: settings.lightHeroImage || '' });
    pushMedia({ kind: 'fallback', productTitle: 'الصورة الافتراضية', category: 'إعدادات', url: settings.defaultProductImage || '' });

    res.json({
      summary: { totalReferences: media.length, uniqueUrls: seenUrls.size, duplicateReferences, missingProducts },
      media: media.slice(0, 1500)
    });
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'تعذر تحميل مركز الصور' }));
  }
});

// H4: failures are counted per (username + IP). The same generic answers are used for unknown users, wrong passwords and
// throttled pairs so usernames cannot be enumerated, and one attacker IP can never lock the real owner out.
const LOGIN_PAIR_MAX_FAILURES = 5, LOGIN_PAIR_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_ACCOUNT_SOFT_LIMIT = 20, LOGIN_ACCOUNT_WINDOW_MS = 60 * 60 * 1000;
const LOGIN_FAILED_MESSAGE = 'اسم المستخدم أو كلمة المرور غير صحيحة';
const LOGIN_THROTTLED_MESSAGE = 'محاولات كثيرة، حاول مرة أخرى لاحقاً';
const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));   // so unknown users cost the same scrypt time

app.post('/api/admin/login', loginLimiter, async (req, res) => {
  try {
    await ensureDBConnection();
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    const ip = getClientIp(req) || 'unknown';
    const normUser = username.toLowerCase().slice(0, 80);
    const pairKey = `login-fail:${normUser}:${ip}`, accountKey = `login-fail-all:${normUser}`;
    let pairFails = 0, accountFails = 0;
    try { [pairFails, accountFails] = await Promise.all([rateLimitPeek(pairKey), rateLimitPeek(accountKey)]); } catch (_) {}
    if (pairFails >= LOGIN_PAIR_MAX_FAILURES) return res.status(429).json({ message: LOGIN_THROTTLED_MESSAGE });
    if (accountFails >= LOGIN_ACCOUNT_SOFT_LIMIT) await new Promise(r => setTimeout(r, 2000));   // global per-account threshold only slows things down
    const user = username ? await AdminUser.findOne({ username }) : null;
    const passwordOk = user ? verifyPassword(user.password, password) : (verifyPassword(DUMMY_PASSWORD_HASH, password), false);
    if (!passwordOk) {
      try {
        const pairHit = await rateLimitHit(pairKey, LOGIN_PAIR_WINDOW_MS);
        if (pairHit.count === LOGIN_PAIR_MAX_FAILURES) sendSecurityAlert('5 محاولات دخول فاشلة', `الحساب "${normUser.slice(0, 40)}" من IP ${ip}`);
        const acc = await rateLimitHit(accountKey, LOGIN_ACCOUNT_WINDOW_MS);
        if (acc.count === LOGIN_ACCOUNT_SOFT_LIMIT) sendSecurityAlert('محاولات دخول فاشلة كثيرة', `الحساب "${normUser.slice(0, 40)}" وصل ${LOGIN_ACCOUNT_SOFT_LIMIT} محاولة فاشلة خلال ساعة (آخر IP: ${ip})`);
      } catch (_) {}
      if (user) await logActivity('فشل تسجيل دخول', `محاولة دخول فاشلة من ${ip}`, user.username);
      return res.status(401).json({ message: LOGIN_FAILED_MESSAGE });
    }

    user.failedLoginCount = 0; user.lockedUntil = null;
    await user.save();

    const safeUser = { id: user._id, username: user.username, role: user.role, roleKey: user.roleKey || 'custom', permissions: user.permissions, totpEnabled: Boolean(user.totpEnabled) };
    if (user.totpEnabled && user.totpSecret) {
      const nonce = crypto.randomBytes(24).toString('hex');
      await MfaTicket.create({ nonce, userId: user._id, expiresAt: new Date(Date.now() + 5 * 60 * 1000) });
      const tempToken = jwt.sign({ sub: user._id.toString(), purpose: 'mfa-login', nonce }, getJwtSecret(), { expiresIn: '5m' });
      return res.json({ message: 'مطلوب رمز التحقق', mfaRequired: true, tempToken, user: safeUser });
    }

    const session = await createAdminSession(user, req); user.lastLoginAt = new Date(); await user.save();
    await logActivity('تسجيل دخول', `تم تسجيل الدخول من ${describeAdminDevice(req)} - ${getClientIp(req) || 'IP غير معروف'}`, user.username);
    res.json({ message: 'تم تسجيل الدخول بنجاح', token: session.token, expiresAt: session.expiresAt, user: safeUser, mfaSetupRequired: mfaSetupRequired(user) });
  } catch (err) {
    console.error('POST /api/admin/login', err);
    const status = /JWT_SECRET/.test(String(err && err.message)) ? 503 : 500;
    res.status(status).json({ message: status === 503 ? 'الخدمة غير متاحة حالياً' : 'خطأ أثناء تسجيل الدخول' });
  }
});

app.post('/api/admin/login/2fa', loginLimiter, async (req, res) => {
  try {
    await ensureDBConnection();
    const payload = jwt.verify(String(req.body?.tempToken || ''), getJwtSecret());
    if (payload.purpose !== 'mfa-login' || !payload.nonce || !payload.sub) return res.status(401).json({ message: 'طلب التحقق غير صالح' });
    const ticket = await MfaTicket.findOne({ nonce: String(payload.nonce), userId: payload.sub, usedAt: null, expiresAt: { $gt: new Date() } });
    if (!ticket) return res.status(401).json({ message: 'انتهى طلب التحقق أو أصبح غير صالح' });
    const user = await AdminUser.findById(payload.sub);
    if (!user || !user.totpEnabled) return res.status(401).json({ message: 'رمز التحقق غير صحيح' });
    if (user.totpLockedUntil && new Date(user.totpLockedUntil) > new Date()) {
      const mins = Math.max(1, Math.ceil((new Date(user.totpLockedUntil).getTime() - Date.now()) / 60000));
      return res.status(429).json({ message: `تم قفل التحقق مؤقتاً. حاول بعد ${mins} دقيقة.` });
    }
    if (!verifyTotp(user.totpSecret, req.body?.code)) {
      // Count wrong codes per user; lock for 15 minutes after 5 failures (same policy as passwords).
      const failures = Number(user.totpFailedCount || 0) + 1;
      const patch = failures >= 5 ? { totpFailedCount: 0, totpLockedUntil: new Date(Date.now() + 15 * 60 * 1000) } : { totpFailedCount: failures };
      await AdminUser.updateOne({ _id: user._id }, { $set: patch }).catch(() => null);
      await logActivity('فشل رمز 2FA', `رمز تحقق خاطئ من ${getClientIp(req) || 'IP غير معروف'}`, user.username);
      return res.status(401).json({ message: 'رمز التحقق غير صحيح' });
    }
    // Single-use: atomically claim the ticket; a replayed temp token finds it already used.
    const claimed = await MfaTicket.findOneAndUpdate({ _id: ticket._id, usedAt: null }, { $set: { usedAt: new Date() } });
    if (!claimed) return res.status(401).json({ message: 'انتهى طلب التحقق أو أصبح غير صالح' });
    await AdminUser.updateOne({ _id: user._id }, { $set: { totpFailedCount: 0, totpLockedUntil: null } });
    const session = await createAdminSession(user, req); user.lastLoginAt = new Date(); await user.save();
    await logActivity('تسجيل دخول 2FA', `تم تسجيل الدخول الآمن من ${describeAdminDevice(req)} - ${getClientIp(req) || 'IP غير معروف'}`, user.username);
    res.json({ message: 'تم تسجيل الدخول بنجاح', token: session.token, expiresAt: session.expiresAt, user: { id:user._id, username:user.username, role:user.role, roleKey:user.roleKey || 'custom', permissions:user.permissions, totpEnabled:true } });
  } catch (err) { res.status(401).json({ message: 'انتهى طلب التحقق أو أصبح غير صالح' }); }
});

app.get('/api/admin/me', requireAdminAuth, async (req, res) => {
  res.json({
    user: {
      id: req.adminUser._id,
      username: req.adminUser.username,
      role: req.adminUser.role,
      permissions: req.adminUser.permissions,
      roleKey: req.adminUser.roleKey || 'custom',
      totpEnabled: Boolean(req.adminUser.totpEnabled),
      mfaSetupRequired: mfaSetupRequired(req.adminUser)
    }
  });
});

app.get('/api/admin/users', requireAdminAuth, requirePermission('manage_users'), async (req, res) => {
  try {
    const users = await AdminUser.find().select('-password -totpSecret -totpPendingSecret');
    const mappedUsers = users.map(u => ({
      id: u._id.toString(),
      username: u.username,
      role: u.role,
      permissions: u.permissions,
      roleKey: u.roleKey || 'custom',
      totpEnabled: Boolean(u.totpEnabled),
      lastLoginAt: u.lastLoginAt
    }));
    res.json(mappedUsers);
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'خطأ في جلب المستخدمين' }));
  }
});

app.get('/api/admin/logs', requireAdminAuth, requirePermission('view_reports'), async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(500, parseInt(req.query.limit) || 150));
    const query = {};
    const search = sanitizePlainText(req.query.search, 120);
    const user = sanitizePlainText(req.query.user, 80);
    const action = sanitizePlainText(req.query.action, 80);
    if (user) query.user = new RegExp(user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    if (action) query.action = new RegExp(action.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [{ details: rx }, { action: rx }, { user: rx }];
    }
    const from = parseOptionalDate(req.query.from); const to = parseOptionalDate(req.query.to);
    if (from || to) { query.timestamp = {}; if (from) query.timestamp.$gte = from; if (to) { const end = new Date(to); end.setHours(23,59,59,999); query.timestamp.$lte = end; } }
    const logs = await ActivityLog.find(query).sort({ timestamp: -1 }).limit(limit).lean();
    res.json(logs);
  } catch (err) {
    (console.error('[route-error]', err), res.status(500).json({ message: 'خطأ في جلب السجل' }));
  }
});

app.post('/api/admin/users', requireAdminAuth, requirePermission('manage_users'), async (req, res) => {
  try {
    const { username, password, role, roleKey, permissions } = req.body || {};
    if (!username || !password) return res.status(400).json({ message: 'اسم المستخدم وكلمة المرور مطلوبان' });
    if (!isValidAdminUsername(username)) return res.status(400).json({ message: 'اسم المستخدم غير صالح' });
    if (String(password).length < MIN_ADMIN_PASSWORD_LENGTH) return res.status(400).json({ message: `كلمة المرور يجب ألا تقل عن ${MIN_ADMIN_PASSWORD_LENGTH} أحرف` });
    const existing = await AdminUser.findOne({ username: String(username).trim() });
    if (existing) return res.status(400).json({ message: 'اسم المستخدم موجود بالفعل' });
    const safePermissions = normalizePermissions(permissions);
    if (safePermissions.length === 0) return res.status(400).json({ message: 'يجب اختيار صلاحية واحدة صحيحة على الأقل' });
    // Only a user who already has 'all' may grant 'all' (or any permission they do not hold).
    if (cannotGrant(req.adminUser, safePermissions)) return res.status(403).json({ message: 'ليس لديك صلاحية لمنح هذه الصلاحيات' });
    const safeRoleKey = safePermissions.includes('all') ? 'owner' : normalizeRoleKey(roleKey);
    const safeRole = ADMIN_ROLE_LABELS[safeRoleKey] || (safePermissions.includes('all') ? 'المالك' : 'مخصص');
    const newUser = new AdminUser({ username: String(username).trim(), password: hashPassword(password), role: safeRole, roleKey: safeRoleKey, permissions: safePermissions });
    await newUser.save();
    await logActivity('إضافة مستخدم', `تم إضافة مستخدم جديد بصلاحيات الإدارة: ${newUser.username} — IP ${getClientIp(req)}`, req.adminUser.username);
    sendSecurityAlert('إضافة مستخدم إدارة', `${req.adminUser.username} أضاف ${newUser.username} (${newUser.permissions.join(', ')}) من ${getClientIp(req)}`);
    res.status(201).json({ id: newUser._id, username: newUser.username, role: newUser.role, roleKey: newUser.roleKey, permissions: newUser.permissions, totpEnabled: Boolean(newUser.totpEnabled) });
  } catch (err) {
    console.error('POST /api/admin/users', err);
    res.status(500).json({ message: 'خطأ في إضافة المستخدم' });
  }
});

app.put('/api/admin/users/:id', requireAdminAuth, requireSelfOrPermission('manage_users'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'معرّف المستخدم غير صالح' });
    const { username, password, currentPassword, role, roleKey, permissions } = req.body || {};
    const target = await AdminUser.findById(req.params.id);
    if (!target) return res.status(404).json({ message: 'المستخدم غير موجود' });
    const isSelf = String(req.adminUser._id) === String(target._id);
    const actorIsFull = hasAllPermission(req.adminUser);
    const canManageUsers = actorIsFull || permsOf(req.adminUser).includes('manage_users');
    const deny = (message = 'ليس لديك صلاحية لتنفيذ هذا الإجراء') => res.status(403).json({ message });

    // Owners (permission 'all') can only be edited by themselves or by another full admin.
    if (hasAllPermission(target) && !actorIsFull && !isSelf) return deny();

    const updateData = {};
    let revokeAll = false, revokeOthers = false;

    if (username !== undefined && String(username).trim() !== '' && String(username).trim() !== target.username) {
      if (!isValidAdminUsername(username)) return res.status(400).json({ message: 'اسم المستخدم غير صالح' });
      if (await AdminUser.exists({ username: String(username).trim(), _id: { $ne: target._id } })) return res.status(400).json({ message: 'اسم المستخدم موجود بالفعل' });
      updateData.username = String(username).trim();
    }

    if (password && String(password).trim() !== '') {
      if (String(password).length < MIN_ADMIN_PASSWORD_LENGTH) return res.status(400).json({ message: `كلمة المرور يجب ألا تقل عن ${MIN_ADMIN_PASSWORD_LENGTH} أحرف` });
      if (isSelf) {
        if (!currentPassword || !verifyPassword(target.password, currentPassword)) return deny('كلمة المرور الحالية غير صحيحة');
        revokeOthers = true;
      } else {
        // Changing someone else's password requires 'all'.
        if (!actorIsFull) return deny();
        revokeAll = true;
      }
      updateData.password = hashPassword(password);
    }

    if (role !== undefined || roleKey !== undefined || permissions !== undefined) {
      if (!canManageUsers) return deny('لا يمكنك تعديل دورك أو صلاحياتك بنفسك');
      const safePermissions = permissions !== undefined ? normalizePermissions(permissions) : null;
      if (safePermissions && safePermissions.length === 0) return res.status(400).json({ message: 'يجب اختيار صلاحية واحدة صحيحة على الأقل' });
      if (isSelf) {
        // A user may never change their own role or permissions (even with manage_users). Re-sending the same values is a no-op.
        const same = (!safePermissions || [...safePermissions].sort().join() === [...permsOf(target)].sort().join()) &&
                     (roleKey === undefined || normalizeRoleKey(roleKey) === (target.roleKey || 'custom'));
        if (!same) return deny('لا يمكنك تعديل دورك أو صلاحياتك بنفسك');
      } else if (safePermissions) {
        if (cannotGrant(req.adminUser, safePermissions)) return deny('ليس لديك صلاحية لمنح هذه الصلاحيات');
        if (hasAllPermission(target) && !safePermissions.includes('all')) {
          const otherFull = await AdminUser.countDocuments({ permissions: 'all', _id: { $ne: target._id } });
          if (otherFull < 1) return res.status(400).json({ message: 'لا يمكن إزالة صلاحيات آخر مدير كامل الصلاحيات' });
        }
        updateData.permissions = safePermissions;
        updateData.roleKey = safePermissions.includes('all') ? 'owner' : normalizeRoleKey(roleKey);
        updateData.role = ADMIN_ROLE_LABELS[updateData.roleKey] || 'مخصص';
        if ([...safePermissions].sort().join() !== [...permsOf(target)].sort().join()) revokeAll = true;
      } else {
        const newKey = normalizeRoleKey(roleKey);
        if (newKey === 'owner' && !hasAllPermission(target)) return deny();
        updateData.roleKey = newKey;
        updateData.role = ADMIN_ROLE_LABELS[newKey] || sanitizePlainText(role, 50) || 'مخصص';
      }
    }

    if (!Object.keys(updateData).length) {
      return res.json({ id: target._id, username: target.username, role: target.role, roleKey: target.roleKey, permissions: target.permissions, totpEnabled: Boolean(target.totpEnabled) });
    }
    const updated = await AdminUser.findByIdAndUpdate(req.params.id, updateData, { new: true });
    if (!updated) return res.status(404).json({ message: 'المستخدم غير موجود' });
    // Password / permission change ends the user's sessions (self password change keeps only the current one).
    if (revokeAll) await revokeAdminSessions(target._id);
    else if (revokeOthers) await revokeAdminSessions(target._id, req.adminJwt?.jti || '');
    await logActivity('تعديل مستخدم', `تم تعديل بيانات أو صلاحيات المستخدم: ${updated.username}${updateData.permissions ? ' (تغيير صلاحيات)' : ''}${updateData.password ? ' (تغيير كلمة مرور)' : ''} — IP ${getClientIp(req)}`, req.adminUser.username);
    if (updateData.permissions || updateData.password) sendSecurityAlert('تغيير صلاحيات أو كلمة مرور مستخدم', `${req.adminUser.username} عدّل ${updated.username}${updateData.permissions ? ' (صلاحيات)' : ''}${updateData.password ? ' (كلمة مرور)' : ''} من ${getClientIp(req)}`);
    res.json({ id: updated._id, username: updated.username, role: updated.role, roleKey: updated.roleKey, permissions: updated.permissions, totpEnabled: Boolean(updated.totpEnabled) });
  } catch (err) {
    console.error('PUT /api/admin/users/:id', err);
    res.status(500).json({ message: 'خطأ في تعديل المستخدم' });
  }
});

app.delete('/api/admin/users/:id', requireAdminAuth, requirePermission('manage_users'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'معرّف المستخدم غير صالح' });
    if (String(req.adminUser._id) === String(req.params.id)) {
      return res.status(400).json({ message: 'لا يمكن حذف حسابك الحالي أثناء تسجيل الدخول به' });
    }
    const user = await AdminUser.findById(req.params.id);
    if (!user) return res.status(404).json({ message: 'المستخدم غير موجود' });
    if (hasAllPermission(user)) {
      if (!hasAllPermission(req.adminUser)) return res.status(403).json({ message: 'ليس لديك صلاحية لتنفيذ هذا الإجراء' });
      const fullAdmins = await AdminUser.countDocuments({ permissions: 'all' });
      if (fullAdmins <= 1) return res.status(400).json({ message: 'لا يمكن حذف آخر مدير كامل الصلاحيات' });
    }
    await logActivity('حذف مستخدم', `تم حذف المستخدم: ${user.username} — IP ${getClientIp(req)}`, req.adminUser.username);
    sendSecurityAlert('حذف مستخدم إدارة', `${req.adminUser.username} حذف ${user.username} من ${getClientIp(req)}`);
    await revokeAdminSessions(user._id);
    await AdminUser.findByIdAndDelete(req.params.id);
    await AdminSession.deleteMany({ userId: user._id });
    res.json({ success: true, message: 'تم حذف المستخدم بنجاح' });
  } catch (err) {
    console.error('DELETE /api/admin/users/:id', err);
    res.status(500).json({ message: 'خطأ في حذف المستخدم' });
  }
});


// ==============================
// V9 PRODUCTION & OPERATIONS API
// ==============================
function parseAnalyticsRange(req) {
  const q = {}; const from = parseOptionalDate(req.query.from), to = parseOptionalDate(req.query.to);
  if (from || to) { q.createdAt = {}; if (from) q.createdAt.$gte = from; if (to) { const end = new Date(to); if (String(req.query.to || '').length <= 10) end.setHours(23,59,59,999); q.createdAt.$lte = end; } }
  return q;
}

app.post('/api/analytics/event', publicWriteLimiter, async (req,res) => {
  try {
    await ensureDBConnection(); const body=req.body||{}; const visitorId=sanitizePlainText(body.visitorId,120), sessionId=sanitizePlainText(body.sessionId,140);
    const allowed=new Set(['page_view','product_view','add_to_cart','remove_from_cart','checkout_started','checkout_contact','checkout_quote','order_submitted','order_completed','whatsapp_click','share','search','return_started']);
    const type=sanitizePlainText(body.type,50); if(!visitorId||!sessionId||!allowed.has(type)) return res.status(400).json({message:'invalid event'});
    const session=await VisitorSession.findOne({sessionId}).lean();
    await VisitorEvent.create({visitorId,sessionId,type,source:session?.source||safeToken(body.source,80)||'Direct',medium:session?.medium||'',campaign:session?.utmCampaign||safeToken(body.campaign,120),path:sanitizePlainText(body.path,500),productId:sanitizePlainText(body.productId,120),productTitle:sanitizePlainText(body.productTitle,180),orderNumber:sanitizePlainText(body.orderNumber,80),value:Math.max(0,Number(body.value)||0),metadata:sanitizeMetadata(body.metadata)});
    res.json({success:true});
  } catch(err){res.status(500).json({message:'event failed'});}
});

app.post('/api/analytics/cart-state', publicWriteLimiter, async (req,res)=>{
  try{
    await ensureDBConnection(); const b=req.body||{}; const visitorId=sanitizePlainText(b.visitorId,120),sessionId=sanitizePlainText(b.sessionId,140); if(!visitorId||!sessionId)return res.status(400).json({message:'missing session'});
    const items=Array.isArray(b.items)?b.items.slice(0,50).map(i=>({productId:sanitizePlainText(i.productId,120),title:sanitizePlainText(i.title,180),variant:sanitizePlainText(i.variant,120),quantity:Math.max(1,Math.min(99,Number(i.quantity)||1)),price:Math.max(0,Number(i.price)||0)})):[];
    if(!items.length){await AbandonedCart.deleteOne({visitorId,sessionId,status:'active'}).catch(()=>null);return res.json({success:true,empty:true});}
    const session=await VisitorSession.findOne({sessionId}).lean(); const stage=['cart','checkout','contact'].includes(b.stage)?b.stage:'cart';
    const subtotal=Math.round(items.reduce((a,i)=>a+i.quantity*i.price,0)*100)/100;
    const doc=await AbandonedCart.findOneAndUpdate({visitorId,sessionId},{$set:{source:session?.source||'Direct',campaign:session?.utmCampaign||'',customerName:sanitizePlainText(b.customerName,100),phone:normalizePhoneNumber(b.phone),stage,items,subtotal,status:'active',lastSeenAt:new Date()},$setOnInsert:{firstSeenAt:new Date()}},{upsert:true,new:true,setDefaultsOnInsert:true});
    res.json({success:true,id:doc._id});
  }catch(err){res.status(500).json({message:'cart state failed'});}
});

app.get('/api/admin/v9/overview', requireAdminAuth, requirePermission('view_reports'), async (req,res)=>{
  try{
    await ensureDBConnection(); const range=parseAnalyticsRange(req); const eventQ={...range}; const orderQ={};
    if(range.createdAt) orderQ.createdAt=range.createdAt;
    const sessionQ={}; if(range.createdAt) sessionQ.startedAt=range.createdAt;
    const [events,orders,sessions,abandoned,returns,topProducts,lastBackup]=await Promise.all([
      VisitorEvent.aggregate([{ $match:eventQ },{ $group:{_id:'$type',count:{$sum:1},sessions:{$addToSet:'$sessionId'}}}]),
      Order.find({...orderQ,posInvoiceId:{$exists:true,$nin:['',null]},status:{$ne:'cancelled'}}).select('visitorId total items createdAt').lean(),
      VisitorSession.find(sessionQ).select('visitorId sessionId source utmCampaign startedAt').lean(),
      AbandonedCart.find({status:'active',...(range.createdAt?{lastSeenAt:range.createdAt}:{})}).sort({lastSeenAt:-1}).limit(300).lean(),
      ReturnRequest.countDocuments({status:{$in:['pending','approved','received']}}),
      Order.aggregate([{ $match:{...orderQ,posInvoiceId:{$exists:true,$nin:['',null]},status:{$ne:'cancelled'}}},{ $unwind:'$items'},{ $group:{_id:'$items.title',qty:{$sum:'$items.quantity'},revenue:{$sum:'$items.lineTotal'}}},{ $sort:{revenue:-1}},{ $limit:8}]),
      BackupRecord.findOne({status:'success'}).sort({createdAt:-1}).lean()
    ]);
    const eventMap={}; for(const e of events)eventMap[e._id]={count:e.count,sessions:e.sessions.filter(Boolean).length};
    const uniqueVisitors=new Set(sessions.map(x=>x.visitorId).filter(Boolean)).size; const totalSessions=sessions.length;
    const revenue=orders.reduce((a,o)=>a+Number(o.total||0),0); const aov=orders.length?revenue/orders.length:0;
    const visitsBySource={}; for(const s1 of sessions){const k=s1.source||'Direct';visitsBySource[k]=(visitsBySource[k]||0)+1;}
    const sessionByVisitor=new Map(); for(const ss of sessions){if(ss.visitorId&&!sessionByVisitor.has(ss.visitorId))sessionByVisitor.set(ss.visitorId,ss);}
    const sourceSales={}; for(const o of orders){const ss=sessionByVisitor.get(o.visitorId);const k=ss?.source||'Direct';if(!sourceSales[k])sourceSales[k]={orders:0,revenue:0};sourceSales[k].orders++;sourceSales[k].revenue+=Number(o.total||0);}
    const sources=[...new Set([...Object.keys(visitsBySource),...Object.keys(sourceSales)])].map(source=>({source,visits:visitsBySource[source]||0,orders:sourceSales[source]?.orders||0,revenue:Math.round((sourceSales[source]?.revenue||0)*100)/100,conversion:(visitsBySource[source]||0)?Math.round(((sourceSales[source]?.orders||0)/(visitsBySource[source]||1))*10000)/100:0})).sort((a,b)=>b.revenue-a.revenue||b.visits-a.visits);
    res.json({generatedAt:new Date().toISOString(),kpis:{uniqueVisitors,totalSessions,orders:orders.length,revenue:Math.round(revenue*100)/100,aov:Math.round(aov*100)/100,abandoned:abandoned.length,pendingReturns:returns,conversion:totalSessions?Math.round(orders.length/totalSessions*10000)/100:0},funnel:{pageViews:eventMap.page_view?.sessions||totalSessions,productViews:eventMap.product_view?.sessions||0,addToCart:eventMap.add_to_cart?.sessions||0,checkout:eventMap.checkout_started?.sessions||0,contact:eventMap.checkout_contact?.sessions||0,submittedOrders:eventMap.order_submitted?.count||0,invoicedSales:orders.length,orders:orders.length},sources,topProducts,abandoned:abandoned.slice(0,30),lastBackup});
  }catch(err){(console.error('[route-error]', err), res.status(500).json({ message: 'تعذر تحميل مركز ذكاء المبيعات' }));}
});

app.get('/api/admin/abandoned-carts', requireAdminAuth, requirePermission('manage_orders'), async(req,res)=>{
  try{const status=['active','recovered','expired'].includes(req.query.status)?req.query.status:'active';const q={status};if(req.query.search){const rx=new RegExp(sanitizePlainText(req.query.search,80).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');q.$or=[{customerName:rx},{phone:rx},{'items.title':rx}];}const carts=await AbandonedCart.find(q).sort({lastSeenAt:-1}).limit(500).lean();res.json(carts);}catch(err){res.status(500).json({message:'تعذر تحميل السلات'});}
});
app.put('/api/admin/abandoned-carts/:id', requireAdminAuth, requirePermission('manage_orders'), async(req,res)=>{const status=['active','recovered','expired'].includes(req.body?.status)?req.body.status:'active';const doc=await AbandonedCart.findByIdAndUpdate(req.params.id,{status},{new:true});res.json(doc);});

app.post('/api/returns', trackLimiter, async(req,res)=>{
  try{
    await ensureDBConnection(); const orderNumber=sanitizePlainText(req.body?.orderNumber,80),phone=normalizePhoneNumber(req.body?.phone);if(!orderNumber||!phone)return res.status(400).json({message:'رقم الطلب ورقم الهاتف مطلوبان'});
    await trackMissDelay(req);const order=await Order.findOne({orderNumber,customerPhone:phone});if(!order){await trackMiss(req);return res.status(404).json({message:'لم يتم العثور على الطلب بهذه البيانات'});}
    if(order.status==='cancelled')return res.status(400).json({message:'لا يمكن إنشاء طلب استرجاع لطلب ملغي'});
    if(!String(order.posInvoiceId||'').trim())return res.status(400).json({message:'لا يمكن طلب استبدال أو استرجاع قبل إنشاء فاتورة البيع من Technology POS'});
    const reason=sanitizePlainText(req.body?.reason,300);if(!reason)return res.status(400).json({message:'سبب الطلب مطلوب'}); const type=req.body?.type==='exchange'?'exchange':'return';
    const requested=Array.isArray(req.body?.items)?req.body.items:[]; const items=(order.items||[]).filter((_,i)=>!requested.length||requested.some(x=>Number(x.index)===i)).map(i=>({title:i.title,variant:i.variant,quantity:i.quantity}));
    const returnNumber=`RET-${Date.now().toString(36).toUpperCase()}-${crypto.randomInt(100000,1000000)}`;
    const doc=await ReturnRequest.create({returnNumber,orderId:order._id,orderNumber:order.orderNumber,customerName:order.customerName,customerPhone:order.customerPhone,type,reason,details:sanitizePlainText(req.body?.details,1000),items,status:'pending',history:[{status:'pending',at:new Date(),note:'تم استلام الطلب من العميل',user:'العميل'}]});
    await VisitorEvent.create({visitorId:order.visitorId||'',sessionId:order.sessionId||'',type:'return_started',orderNumber:order.orderNumber,value:order.total,metadata:{returnNumber,type}}).catch(()=>null);
    res.status(201).json({success:true,returnNumber:doc.returnNumber,status:doc.status});
  }catch(err){res.status(500).json({message:'تعذر إرسال طلب الاستبدال أو الاسترجاع'});}
});
app.get('/api/returns/track', trackLimiter, async(req,res)=>{try{await ensureDBConnection();const returnNumber=sanitizePlainText(req.query.returnNumber,80),phone=normalizePhoneNumber(req.query.phone);if(!returnNumber||!phone)return res.status(400).json({message:'رقم الطلب ورقم الهاتف مطلوبان'});await trackMissDelay(req);const doc=await ReturnRequest.findOne({returnNumber,customerPhone:phone}).lean();if(!doc){await trackMiss(req);return res.status(404).json({message:'لم يتم العثور على الطلب بهذه البيانات'});}res.json({returnNumber:doc.returnNumber,orderNumber:doc.orderNumber,type:doc.type,status:doc.status,reason:doc.reason,items:doc.items,history:doc.history,createdAt:doc.createdAt});}catch(err){res.status(500).json({message:'تعذر تتبع الطلب'});}});
app.get('/api/admin/returns', requireAdminAuth, requirePermission('manage_returns'), async(req,res)=>{const q={};if(req.query.status)q.status=sanitizePlainText(req.query.status,30);res.json(await ReturnRequest.find(q).sort({createdAt:-1}).limit(500).lean());});
app.put('/api/admin/returns/:id', requireAdminAuth, requirePermission('manage_returns'), async(req,res)=>{try{const allowed=['pending','approved','rejected','received','refunded','replaced','closed'];const status=allowed.includes(req.body?.status)?req.body.status:null;const doc=await ReturnRequest.findById(req.params.id);if(!doc)return res.status(404).json({message:'الطلب غير موجود'});if(status&&status!==doc.status){doc.status=status;doc.history.push({status,at:new Date(),note:sanitizePlainText(req.body?.note,500),user:req.adminUser.username});}if(req.body?.adminNote!==undefined)doc.adminNote=sanitizePlainText(req.body.adminNote,1000);doc.updatedAt=new Date();await doc.save();await logActivity('تحديث مرتجع',`${doc.returnNumber} → ${doc.status}`,req.adminUser.username);res.json(doc);}catch(err){res.status(500).json({message:'تعذر تحديث الطلب'});}});

app.get('/api/admin/security/sessions', requireAdminAuth, async(req,res)=>{const docs=await AdminSession.find({userId:req.adminUser._id,expiresAt:{$gt:new Date()}}).sort({lastSeenAt:-1}).lean();res.json(docs.map(x=>({_id:x._id,jti:x.jti===req.adminJwt?.jti?'current':x.jti.slice(0,8),ip:x.ip,deviceLabel:x.deviceLabel,userAgent:x.userAgent,createdAt:x.createdAt,lastSeenAt:x.lastSeenAt,expiresAt:x.expiresAt,revokedAt:x.revokedAt,current:x.jti===req.adminJwt?.jti})));});
app.post('/api/admin/security/sessions/:id/revoke', requireAdminAuth, async(req,res)=>{const session=await AdminSession.findOne({_id:req.params.id,userId:req.adminUser._id});if(!session)return res.status(404).json({message:'الجلسة غير موجودة'});session.revokedAt=new Date();await session.save();res.json({success:true,current:session.jti===req.adminJwt?.jti});});
app.post('/api/admin/security/sessions/revoke-others', requireAdminAuth, async(req,res)=>{await AdminSession.updateMany({userId:req.adminUser._id,jti:{$ne:req.adminJwt?.jti||''},revokedAt:null},{$set:{revokedAt:new Date()}});res.json({success:true});});
app.post('/api/admin/logout', requireAdminAuth, async(req,res)=>{try{if(req.adminJwt?.jti)await AdminSession.updateOne({userId:req.adminUser._id,jti:req.adminJwt.jti},{$set:{revokedAt:new Date()}});await logActivity('تسجيل خروج','تم إنهاء جلسة الإدارة الحالية',req.adminUser.username);res.json({success:true});}catch(_){res.json({success:true});}});
app.post('/api/admin/security/2fa/setup', requireAdminAuth, async(req,res)=>{const user=await AdminUser.findById(req.adminUser._id);const secret=generateTotpSecret();user.totpPendingSecret=secret;await user.save();const issuer=encodeURIComponent('Technology Store Admin');const account=encodeURIComponent(user.username);res.json({secret,otpauthUri:`otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}&digits=6&period=30`});});
app.post('/api/admin/security/2fa/enable', requireAdminAuth, async(req,res)=>{const user=await AdminUser.findById(req.adminUser._id);if(!user?.totpPendingSecret||!verifyTotp(user.totpPendingSecret,req.body?.code))return res.status(400).json({message:'رمز التحقق غير صحيح'});user.totpSecret=user.totpPendingSecret;user.totpPendingSecret='';user.totpEnabled=true;await user.save();await logActivity('تفعيل 2FA','تم تفعيل المصادقة الثنائية',user.username);res.json({success:true});});
app.post('/api/admin/security/2fa/disable', requireAdminAuth, async(req,res)=>{const user=await AdminUser.findById(req.adminUser._id);if(user.totpEnabled&&user.totpSecret&&!verifyTotp(user.totpSecret,req.body?.code))return res.status(400).json({message:'رمز التحقق غير صحيح'});user.totpEnabled=false;user.totpSecret='';user.totpPendingSecret='';await user.save();await logActivity('إلغاء 2FA','تم إلغاء المصادقة الثنائية',user.username);res.json({success:true});});

app.get('/api/admin/system/health', requireAdminAuth, requireAnyPermission('view_reports','manage_system','manage_security'), async(req,res)=>{
  try{const settings=await getOrCreateSettings();const [lastSync,pendingPos,lastBackup,activeCarts,pendingReturns,totalProducts,totalOrders]=await Promise.all([Product.findOne({lastSyncedAt:{$ne:null}}).sort({lastSyncedAt:-1}).select('lastSyncedAt').lean(),Order.countDocuments({status:{$in:['pending','received_by_pos']},$or:[{posInvoiceId:''},{posInvoiceId:null},{posInvoiceId:{$exists:false}}]}),BackupRecord.findOne().sort({createdAt:-1}).lean(),AbandonedCart.countDocuments({status:'active'}),ReturnRequest.countDocuments({status:'pending'}),Product.countDocuments(),Order.countDocuments()]);res.json({generatedAt:new Date().toISOString(),database:{ok:mongoose.connection.readyState===1,state:mongoose.connection.readyState},cloudinary:{ok:Boolean(process.env.CLOUDINARY_CLOUD_NAME&&process.env.CLOUDINARY_API_KEY&&process.env.CLOUDINARY_API_SECRET)},pos:{configured:Boolean(String(settings.posApiKey||process.env.POS_API_KEY||'').trim()),lastProductSync:lastSync?.lastSyncedAt||null,pendingOrders:pendingPos},backup:{last:lastBackup,cronConfigured:Boolean(process.env.CRON_SECRET)},store:{products:totalProducts,orders:totalOrders,activeAbandonedCarts:activeCarts,pendingReturns},runtime:{node:process.version,uptimeSeconds:Math.round(process.uptime()),environment:process.env.VERCEL_ENV||process.env.NODE_ENV||'local'}});}catch(err){(console.error('[route-error]', err), res.status(500).json({ message: 'تعذر فحص النظام' }));}
});
app.get('/api/admin/pos/health', requireAdminAuth, requireAnyPermission('view_reports','manage_system','manage_security'), async(req,res)=>{const settings=await getOrCreateSettings();const last=await Product.findOne({lastSyncedAt:{$ne:null}}).sort({lastSyncedAt:-1}).select('lastSyncedAt').lean();const [syncedProducts,pendingOrders,receivedOrders]=await Promise.all([Product.countDocuments({source:'pos'}),Order.countDocuments({status:'pending'}),Order.countDocuments({status:'received_by_pos'})]);const invoicedOrders=await Order.countDocuments({posInvoiceId:{$exists:true,$nin:['',null]}});res.json({configured:Boolean(String(settings.posApiKey||process.env.POS_API_KEY||'').trim()),lastProductSync:last?.lastSyncedAt||null,syncedProducts,pendingOrders,receivedOrders,invoicedOrders});});

async function buildCurrentBackupData({ keepSecrets = false } = {}){const [categories,products,settingsRaw,orders,analytics,coupons,reviews,stockNotify,returns,maintenance,maintenanceCatalog,programs]=await Promise.all([Category.find().lean(),Product.find().lean(),Settings.find().lean(),Order.find().lean(),Analytics.find().lean(),Coupon.find().lean(),Review.find().lean(),StockNotify.find().lean(),ReturnRequest.find().lean(),MaintenanceRequest.find().lean(),MaintenanceCatalog.find().lean(),Program.find().lean()]);const settings=keepSecrets?settingsRaw:settingsRaw.map(({posApiKey,...rest})=>rest);return{backupVersion:11,createdAt:new Date().toISOString(),categories,products,settings,orders,analytics,coupons,reviews,stockNotify,returns,maintenance,maintenanceCatalog,programs};}
async function createCloudBackup(trigger='manual',triggeredBy='system'){
  let tmpPath = '';
  try {
    if (!(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET)) throw new Error('Cloudinary غير مضبوط');
    const data = await buildCurrentBackupData();
    const json = JSON.stringify(data);
    const stamp = new Date().toISOString().replace(/[:.]/g,'-');
    const publicId = `technology-store/backups/backup_${stamp}`;
    tmpPath = path.join('/tmp', `technology-store-backup-${stamp}.json`);
    fs.writeFileSync(tmpPath, json, { encoding:'utf8', mode:0o600 });
    // النسخ الاحتياطية قد تحتوي بيانات عملاء؛ لذلك ترفع كأصل authenticated وليس رابطاً عاماً.
    const result = await cloudinary.uploader.upload(tmpPath, { resource_type:'raw', type:'authenticated', public_id:publicId, overwrite:false });
    const rec = await BackupRecord.create({ publicId:result.public_id, url:'', bytes:Buffer.byteLength(json), status:'success', trigger, triggeredBy });
    const old = await BackupRecord.find({status:'success'}).sort({createdAt:-1}).skip(14).lean();
    for (const x of old) {
      if (x.publicId) cloudinary.uploader.destroy(x.publicId,{resource_type:'raw',type:'authenticated',invalidate:true}).catch(()=>null);
      await BackupRecord.deleteOne({_id:x._id}).catch(()=>null);
    }
    return rec;
  } catch(err) {
    await BackupRecord.create({status:'failed',trigger,triggeredBy,error:String(err.message||err).slice(0,500)}).catch(()=>null);
    throw err;
  } finally {
    if (tmpPath) { try { fs.unlinkSync(tmpPath); } catch (_) {} }
  }
}
app.get('/api/admin/backups/cloud', requireAdminAuth, requirePermission('manage_backup'), async(req,res)=>{res.json(await BackupRecord.find().sort({createdAt:-1}).limit(50).select('-url').lean());});
app.get('/api/admin/backups/cloud/:id/link', requireAdminAuth, requirePermission('manage_backup'), async(req,res)=>{try{const rec=await BackupRecord.findById(req.params.id).lean();if(!rec||rec.status!=='success'||!rec.publicId)return res.status(404).json({message:'النسخة غير موجودة'});const url=cloudinary.url(rec.publicId,{resource_type:'raw',type:'authenticated',secure:true,sign_url:true});await logActivity('تحميل نسخة سحابية',`${rec.publicId} — IP ${getClientIp(req)}`,req.adminUser.username);sendSecurityAlert('تحميل نسخة احتياطية سحابية',`${req.adminUser.username} من ${getClientIp(req)}`);res.json({url});}catch(err){res.status(500).json({message:'تعذر إنشاء رابط التحميل الآمن'});}});
app.post('/api/admin/backups/cloud', requireAdminAuth, requirePermission('manage_backup'), async(req,res)=>{try{const rec=await createCloudBackup('manual',req.adminUser.username);await logActivity('نسخة احتياطية سحابية',`تم إنشاء ${rec.publicId} — IP ${getClientIp(req)}`,req.adminUser.username);res.json({_id:rec._id,publicId:rec.publicId,bytes:rec.bytes,status:rec.status,trigger:rec.trigger,triggeredBy:rec.triggeredBy,createdAt:rec.createdAt});}catch(err){console.error('[route-error]',err);res.status(500).json({message:'تعذر إنشاء النسخة الاحتياطية'});}});
app.get('/api/cron/backup', async(req,res)=>{try{const secret=String(process.env.CRON_SECRET||'');const supplied=String(req.headers.authorization||'').replace(/^Bearer\s+/i,'');if(!secret)return res.status(503).json({message:'الخدمة غير متاحة'});if(!supplied||!crypto.timingSafeEqual(sha256(supplied),sha256(secret))){sendSecurityAlert('محاولة وصول للـ cron بسر غير صحيح',`IP ${getClientIp(req)}`);return res.status(401).json({message:'Unauthorized'});}const rec=await createCloudBackup('cron','Vercel Cron');res.json({success:true,id:rec._id});}catch(err){console.error('[route-error] cron backup',err);res.status(500).json({message:'تعذر إنشاء النسخة الاحتياطية'});}});

// M3: last-resort handler. Always JSON, never an HTML stack/error page, never err.message.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err && (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400))) return res.status(400).json({ message: 'طلب غير صالح' });
  if (err && err.type === 'entity.too.large') return res.status(413).json({ message: 'حجم الطلب كبير جداً' });
  console.error('[unhandled-error]', req.method, req.path, err);
  res.status(500).json({ message: 'حدث خطأ غير متوقع' });
});

// تشغيل السيرفر محلياً
const PORT = process.env.PORT || 5000;
if (require.main === module) {
  app.listen(PORT, () => console.log(`🚀 السيرفر يعمل على منفذ: ${PORT}`));
}

// التصدير الصحيح والكامل للـ Serverless (تم تعديل الـ le.exports الخطأ)
module.exports = app;
module.exports.handler = serverless(app);
// Internals used only by the automated tests in /tests (never exposed over HTTP).
module.exports.__internals = { initDefaultAdmin, migrateLegacyPasswords, restoreOfferPlatesAsMainImages, validateEnvironment, isWeakSecret, createRateLimiter, rateLimitHit, rateLimitPeek, getClientIp, hashPassword, verifyPassword, generateTotpCode, createAdminSession, ensureDBConnection };
