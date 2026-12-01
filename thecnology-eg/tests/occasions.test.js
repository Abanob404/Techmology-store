// v2.9.5: occasions logic (status, active pick, overlay onto the legacy flat fields, input sanitising).
// Extracts the helper block from server/index.js so it runs without MongoDB.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '../server/index.js'), 'utf8');
const block = src.slice(src.indexOf('// ---- v2.9.5 occasions ----'), src.indexOf('function isWindowActive(startAt, endAt) {'));
const ctx = vm.createContext({ Date, Math, JSON, String, Array, Map, Set, Number, Boolean, URL, Error, Object });
vm.runInContext(`
function parseBool(v){return v===true||v==='true'||v==='1'||v===1||v==='on';}
function parseOptionalDate(v){const r=String(v||'').trim();if(!r)return undefined;const d=new Date(r);return Number.isNaN(d.getTime())?undefined:d;}
function sanitizePlainText(v,m=500){return String(v||'').replace(/[<>]/g,'').trim().slice(0,m);}
function normalizePublicUrl(v){try{const u=new URL(String(v),'https://x.test');return ['https:','http:'].includes(u.protocol)?u.toString():'';}catch(_){return '';}}
` + block + ';this.api={applyOccasionOverlay,sanitizeOccasionsInput,occasionStatus};', ctx);
const { applyOccasionOverlay, sanitizeOccasionsInput, occasionStatus } = ctx.api;
const day = 86400000, iso = d => new Date(Date.now() + d * day).toISOString();
const oc = (o) => ({ id: 'a', enabled: true, bannerEnabled: true, bannerText: 'T', buttonText: 'B', link: '/x', effect: 'snow', intensity: 'low', message: 'M', startsAt: iso(-1), endsAt: iso(1), ...o });

test('status: active, scheduled, ended, disabled', () => {
  assert.equal(occasionStatus(oc({})), 'active');
  assert.equal(occasionStatus(oc({ startsAt: iso(1), endsAt: iso(2) })), 'scheduled');
  assert.equal(occasionStatus(oc({ startsAt: iso(-3), endsAt: iso(-2) })), 'ended');
  assert.equal(occasionStatus(oc({ enabled: false })), 'disabled');
  assert.equal(occasionStatus(oc({ startsAt: null, endsAt: null })), 'active');
});
test('overlay does nothing until occasions were saved once (legacy fields stay in charge)', () => {
  const d = { occasionsManaged: false, promoBannerEnabled: true, promoBannerText: 'old' };
  assert.equal(applyOccasionOverlay(d).promoBannerText, 'old');
});
test('overlay writes the flat fields the storefront reads, from the active occasion', () => {
  const d = applyOccasionOverlay({ occasionsManaged: true, occasions: [oc({ id: 'x', startsAt: iso(5), endsAt: iso(9), bannerText: 'later' }), oc({ id: 'y' })] });
  assert.equal(d.promoBannerEnabled, true); assert.equal(d.promoBannerText, 'T'); assert.equal(d.seasonalEffect, 'snow'); assert.equal(d.seasonalEffectActive, true);
  assert.equal(d.occasions.find(o => o.id === 'x').status, 'scheduled');
});
test('overlay: nothing active means banner and effect are off', () => {
  const d = applyOccasionOverlay({ occasionsManaged: true, occasions: [oc({ endsAt: iso(-1), startsAt: iso(-5) }), oc({ enabled: false })] });
  assert.equal(d.promoBannerEnabled, false); assert.equal(d.seasonalEffectEnabled, false); assert.equal(d.seasonalEffect, 'off');
});
test('overlay: when two are active the one that started last wins; banner and effect picked separately', () => {
  const d = applyOccasionOverlay({ occasionsManaged: true, occasions: [oc({ id: 'old', startsAt: iso(-10), bannerText: 'old', effect: 'hearts' }), oc({ id: 'new', startsAt: iso(-1), bannerText: 'new', effect: 'off' })] });
  assert.equal(d.promoBannerText, 'new'); assert.equal(d.seasonalEffect, 'hearts');
});
test('sanitize: trims, validates links and dates, rejects bad json', () => {
  const [o] = sanitizeOccasionsInput(JSON.stringify([{ id: 'a b', name: '<b>Eid</b>', enabled: 'true', link: 'javascript:alert(1)x'.replace('javascript:', 'https://ok.test/'), effect: 'bogus', startsAt: '2026-12-01T00:00:00Z' }]), []);
  assert.equal(o.id, 'ab'); assert.equal(o.name, 'bEid/b'); assert.equal(o.effect, 'off'); assert.equal(o.enabled, true);
  assert.throws(() => sanitizeOccasionsInput('{bad', []), /غير صالحة/);
  assert.throws(() => sanitizeOccasionsInput(JSON.stringify([{ name: 'x', link: 'javascript:alert(1)' }]), []), /رابط/);
  assert.throws(() => sanitizeOccasionsInput(JSON.stringify([{ name: 'x', startsAt: '2026-12-05T00:00:00Z', endsAt: '2026-12-01T00:00:00Z' }]), []), /النهاية/);
});
test('sanitize: image of an existing occasion is kept from the stored one, not from the client', () => {
  const [o] = sanitizeOccasionsInput(JSON.stringify([{ id: 'a', name: 'x', image: 'https://evil.test/i.png' }]), [{ id: 'a', image: 'https://res.cloudinary.com/i.webp', imagePublicId: 'p1' }]);
  assert.equal(o.image, 'https://res.cloudinary.com/i.webp'); assert.equal(o.imagePublicId, 'p1');
  const [n] = sanitizeOccasionsInput(JSON.stringify([{ id: 'b', name: 'x', image: 'https://evil.test/i.png' }]), []);
  assert.equal(n.image, '');
});
test('v2.9.6: overlay passes the resolved theme to the storefront', () => {
  const d = applyOccasionOverlay({ occasionsManaged: true, occasions: [oc({ id: 'a', preset: 'ramadan', theme: 'ramadan', effect: 'ramadan' })] });
  assert.equal(d.promoBannerTheme, 'ramadan'); assert.equal(d.seasonalTheme, 'ramadan');
});
test('v2.9.6: theme falls back to preset then to effect; cleared when nothing is active', () => {
  const d = applyOccasionOverlay({ occasionsManaged: true, occasions: [oc({ id: 'a', preset: 'winter' })] });
  assert.equal(d.seasonalTheme, 'winter');
  const d2 = applyOccasionOverlay({ occasionsManaged: true, occasions: [oc({ id: 'a', preset: 'custom', effect: 'snow' })] });
  assert.equal(d2.seasonalTheme, 'winter');
  const d3 = applyOccasionOverlay({ occasionsManaged: true, occasions: [oc({ enabled: false })] });
  assert.equal(d3.promoBannerTheme, ''); assert.equal(d3.seasonalTheme, '');
});
test('v2.9.6: sanitize whitelists the theme', () => {
  const [o] = sanitizeOccasionsInput(JSON.stringify([{ id: 'a', name: 'x', theme: 'ramadan' }]), []);
  assert.equal(o.theme, 'ramadan');
  const [b] = sanitizeOccasionsInput(JSON.stringify([{ id: 'b', name: 'x', theme: 'hax' }]), []);
  assert.equal(b.theme, '');
});
