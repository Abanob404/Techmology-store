/* v2.9.5 admin: occasions and banners (list of occasions, each with dates, banner and effect). */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const toast = m => (typeof window.showToast === 'function' ? window.showToast(m) : alert(m));
const EFFECTS = [['off', 'بدون تأثير'], ['snow', '❄️ ثلج'], ['hearts', '❤️ قلوب'], ['spring', '🌸 ورد'], ['autumn', '🍂 أوراق خريف'], ['ramadan', '🌙 هلال ونجوم'], ['eid', '✨ نجوم واحتفال'], ['confetti', '🎉 كونفيتي']];
const INTENS = [['low', 'خفيفة'], ['medium', 'متوسطة'], ['high', 'عالية']];
const STATUS = { active: ['شغالة الآن', 'is-active'], scheduled: ['مجدولة', 'is-scheduled'], ended: ['انتهت', 'is-ended'], disabled: ['متوقفة', 'is-disabled'] };
const z = n => String(n).padStart(2, '0');
const toLocal = iso => { if (!iso) return ''; const d = new Date(iso); if (isNaN(d)) return ''; return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };
const toISO = v => { if (!v) return null; const d = new Date(v); return isNaN(d) ? null : d.toISOString(); };
const newId = () => 'oc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
// Fixed-date presets get the next upcoming dates. Moving holidays (Ramadan, Eids) need dates from the admin.
function nextRange(m1, d1, m2, d2) {
  const now = new Date(); let y = now.getFullYear();
  for (let i = 0; i < 2; i++) {
    let s = new Date(y + i, m1 - 1, d1, 0, 0), e = new Date(y + i + (m2 < m1 ? 1 : 0), m2 - 1, d2, 23, 59);
    if (e >= now) return [toLocal(s), toLocal(e)];
  }
  return ['', ''];
}
// Default copy (text/button/greeting/campaign) comes from the theme registry in occasions-themes.js.
const PRESETS = [
  { key: 'christmas', icon: '🎄', name: 'الكريسماس', effect: 'snow', range: [12, 20, 12, 26] },
  { key: 'newyear', icon: '🎆', name: 'رأس السنة', effect: 'confetti', range: [12, 26, 1, 2] },
  { key: 'ramadan', icon: '🌙', name: 'رمضان', effect: 'ramadan' },
  { key: 'eidfitr', icon: '✨', name: 'عيد الفطر', effect: 'eid' },
  { key: 'eidadha', icon: '🐑', name: 'عيد الأضحى', effect: 'eid' },
  { key: 'whitefriday', icon: '🏷️', name: 'الجمعة البيضاء', effect: 'confetti', range: [11, 20, 11, 30] },
  { key: 'valentine', icon: '❤️', name: 'عيد الحب', effect: 'hearts', range: [2, 10, 2, 15] },
  { key: 'mothers', icon: '💐', name: 'عيد الأم', effect: 'spring', range: [3, 15, 3, 21] },
  { key: 'school', icon: '🎒', name: 'العودة للمدارس', effect: 'confetti', range: [9, 1, 9, 25] },
  { key: 'winter', icon: '❄️', name: 'الشتاء', effect: 'snow', range: [12, 1, 2, 28] },
  { key: 'autumn', icon: '🍂', name: 'الخريف', effect: 'autumn', range: [9, 22, 12, 20] },
  { key: 'custom', icon: '⭐', name: 'مناسبة مخصصة', effect: 'off' }
];
const themeOf = o => { if (!window.OccasionFX) return ''; return OccasionFX.resolveTheme(o.theme || (o.preset && o.preset !== 'custom' ? o.preset : '') || o.effect) || ''; };
const THEME_OPTS = () => Object.entries((window.OccasionFX && OccasionFX.THEMES) || {}).map(([k, t]) => [k, `${t.icon} ${t.label}`]);
const campaignOf = o => { const t = (window.OccasionFX && OccasionFX.THEMES[themeOf(o)]); return (t && t.copy && t.copy.campaign) || ''; };
const iconOf = o => (PRESETS.find(p => p.key === o.preset) || PRESETS[PRESETS.length - 1]).icon;
let list = [], open = new Set(), files = new Map(), dirty = false, migrated = false, loaded = false;

function statusOf(o) {
  if (!o.enabled) return 'disabled';
  const now = Date.now(), s = o.startsAt ? new Date(o.startsAt).getTime() : 0, e = o.endsAt ? new Date(o.endsAt).getTime() : Infinity;
  return now < s ? 'scheduled' : now > e ? 'ended' : 'active';
}
const fmt = iso => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'short', year: 'numeric' }); };
const range = o => (!o.startsAt && !o.endsAt) ? 'بدون تواريخ (شغالة طول ما هي مفعّلة)' : `${o.startsAt ? 'من ' + fmt(o.startsAt) : ''} ${o.endsAt ? 'إلى ' + fmt(o.endsAt) : 'بدون نهاية'}`.trim();

function fromLegacy(s) {
  const out = [];
  const hasBanner = Boolean(s.promoBannerText || s.promoBannerEnabled);
  const hasFx = Boolean((s.seasonalEffect && s.seasonalEffect !== 'off') || s.seasonalMessage || s.seasonalEffectEnabled);
  const base = { enabled: false, startsAt: null, endsAt: null, bannerEnabled: false, bannerText: '', buttonText: 'اكتشف الآن', link: '/products', image: '', effect: 'off', intensity: 'medium', message: '' };
  const banner = () => ({ bannerEnabled: true, bannerText: s.promoBannerText || '', buttonText: s.promoBannerButtonText || 'اكتشف الآن', link: s.promoBannerLink || '/products', image: s.promoBannerImage || '', imageFrom: s.promoBannerImage ? 'legacy' : '' });
  const fx = () => ({ effect: s.seasonalEffect || 'off', intensity: s.seasonalEffectIntensity || 'medium', message: s.seasonalMessage || '' });
  const same = (s.promoBannerStartsAt || '') === (s.seasonalEffectStartsAt || '') && (s.promoBannerEndsAt || '') === (s.seasonalEffectEndsAt || '');
  if (hasBanner && hasFx && same && Boolean(s.promoBannerEnabled) === Boolean(s.seasonalEffectEnabled)) {
    out.push({ ...base, id: newId(), preset: 'custom', name: 'المناسبة الحالية', enabled: Boolean(s.promoBannerEnabled), startsAt: s.promoBannerStartsAt || null, endsAt: s.promoBannerEndsAt || null, ...banner(), ...fx() });
  } else {
    if (hasBanner) out.push({ ...base, id: newId(), preset: 'custom', name: 'البانر الحالي', enabled: Boolean(s.promoBannerEnabled), startsAt: s.promoBannerStartsAt || null, endsAt: s.promoBannerEndsAt || null, ...banner() });
    if (hasFx) { const nm = (EFFECTS.find(e => e[0] === s.seasonalEffect) || [0, ''])[1].replace(/^\S+\s/, ''); out.push({ ...base, id: newId(), preset: 'custom', name: 'تأثير المناسبة الحالي' + (nm && s.seasonalEffect !== 'off' ? ' (' + nm + ')' : ''), enabled: Boolean(s.seasonalEffectEnabled), startsAt: s.seasonalEffectStartsAt || null, endsAt: s.seasonalEffectEndsAt || null, ...fx() }); }
  }
  return out;
}

window.loadOccasions = function (s) {
  if (!s) return;
  if (loaded && dirty) return; // do not wipe unsaved edits when settings reload in the background
  files = new Map(); dirty = false; loaded = true;
  if (s.occasionsManaged) { list = (s.occasions || []).map(o => ({ ...o })); migrated = false; }
  else { list = fromLegacy(s); migrated = list.length > 0; dirty = migrated; }
  if (!open.size && list.length) open = new Set(list.length === 1 ? [list[0].id] : []);
  render();
};

const sel = (id, opts, val) => `<select data-k="${id}">${opts.map(o => `<option value="${o[0]}" ${o[0] === val ? 'selected' : ''}>${o[1]}</option>`).join('')}</select>`;
function bannerMock(o, img) {
  const t = themeOf(o), fx = window.OccasionFX, themed = Boolean(t && fx);
  const bg = img ? ` style="--promo-image:url('${esc(img).replace(/'/g, '%27')}')"` : '';
  const decor = (themed && !img) ? `<div class="occ-banner-decor" aria-hidden="true">${fx.decor(t)}</div>` : '';
  const icon = themed ? `<span class="occ-banner-icon" aria-hidden="true">${fx.decorIcon(t)}</span>` : '';
  return `<div class="occ-preview"><aside class="store-promo-banner${themed ? ` occ-themed occ-theme-${t}` : ''}"><div class="store-promo-banner__inner"${bg}>${decor}<div class="store-promo-banner__copy">${icon}<strong>${esc(o.bannerText || 'نص البانر يظهر هنا')}</strong></div><span class="store-promo-banner__cta">${esc(o.buttonText || 'اكتشف الآن')} <span class="material-symbols-outlined">arrow_back</span></span></div></aside></div>`;
}
function card(o) {
  const st = STATUS[statusOf(o)], isOpen = open.has(o.id);
  const img = files.has(o.id) ? files.get(o.id).url : (o.removeImage ? '' : o.image);
  return `<article class="occ-card ${st[1]} ${isOpen ? 'is-open' : ''}" data-id="${esc(o.id)}">
  <div class="occ-head">
    <button type="button" class="occ-title" data-act="toggle" aria-expanded="${isOpen}"><span class="occ-ico">${iconOf(o)}</span><span class="occ-name"><strong>${esc(o.name)}</strong><small>${esc(range(o))}</small></span></button>
    <span class="occ-badge ${st[1]}">${st[0]}</span>
    <label class="occ-switch" title="تفعيل / إيقاف"><input type="checkbox" data-k="enabled" ${o.enabled ? 'checked' : ''}><i></i></label>
  </div>
  <div class="occ-summary">${o.bannerEnabled && o.bannerText ? '<span>🔔 بانر</span>' : ''}${o.effect !== 'off' ? `<span>${(EFFECTS.find(e => e[0] === o.effect) || ['', ''])[1]}</span>` : ''}${o.message ? '<span>💬 رسالة</span>' : ''}</div>
  <div class="occ-body" ${isOpen ? '' : 'hidden'}>
    <div class="occ-grid">
      <label class="occ-wide">اسم المناسبة <small>(للأدمن فقط)</small><input data-k="name" maxlength="60" value="${esc(o.name)}"></label>
      <label>تبدأ من<input type="datetime-local" data-k="startsAt" value="${toLocal(o.startsAt)}"></label>
      <label>تنتهي في<input type="datetime-local" data-k="endsAt" value="${toLocal(o.endsAt)}"></label>
      <p class="occ-hint occ-wide">تشتغل تلقائياً في المدة دي طالما مفعّلة، وتقف لوحدها بعد النهاية. لو التاريخين فاضيين تفضل شغالة.</p>
      <label class="occ-wide">شكل المناسبة (الثيم)${sel('theme', THEME_OPTS(), themeOf(o) || 'custom')}</label>
      ${campaignOf(o) ? `<p class="occ-tip occ-wide">💡 اقتراح حملة: ${esc(campaignOf(o))}</p>` : ''}
      <h4 class="occ-sub occ-wide">البانر العلوي</h4>
      <label class="occ-check occ-wide"><input type="checkbox" data-k="bannerEnabled" ${o.bannerEnabled ? 'checked' : ''}> إظهار بانر لهذه المناسبة</label>
      <div class="occ-fields occ-wide" ${o.bannerEnabled ? '' : 'hidden'}>
        <div class="occ-grid">
          <label class="occ-wide">نص البانر<input data-k="bannerText" maxlength="220" value="${esc(o.bannerText)}" placeholder="مثال: عروض رأس السنة بدأت الآن 🎉"></label>
          <label>نص الزر<input data-k="buttonText" maxlength="40" value="${esc(o.buttonText)}"></label>
          <label>رابط الزر<input data-k="link" dir="ltr" value="${esc(o.link)}" placeholder="/products"></label>
          <div class="occ-wide occ-img">
            ${img ? `<img src="${esc(img)}" alt="" onerror="this.style.display='none'">` : '<span class="occ-noimg">بدون صورة خلفية</span>'}
            <div class="occ-img-btns"><label class="occ-btn">رفع صورة من الجهاز<input type="file" data-k="image" accept="image/webp,image/jpeg,image/png" hidden></label>
            ${img ? '<button type="button" class="occ-btn is-danger" data-act="rmimg">حذف الصورة</button>' : ''}</div>
          </div>
          <div class="occ-wide"><small class="occ-hint">معاينة البانر</small>${bannerMock(o, img)}</div>
        </div>
      </div>
      <h4 class="occ-sub occ-wide">تأثير المناسبة</h4>
      <label>نوع التأثير${sel('effect', EFFECTS, o.effect)}</label>
      <label>الكثافة${sel('intensity', INTENS, o.intensity)}</label>
      <label class="occ-wide">رسالة ترحيب قصيرة <small>(اختياري)</small><input data-k="message" maxlength="160" value="${esc(o.message)}" placeholder="مثال: كل سنة وأنتم طيبين ❤️"></label>
      <p class="occ-hint occ-wide">التأثير خفيف ولا يمنع الضغط، ويتوقف تلقائياً لمن مفعّل عنده Reduce Motion.</p>
    </div>
    <div class="occ-actions">
      <button type="button" class="occ-btn" data-act="preview">👀 معاينة التأثير</button>
      <button type="button" class="occ-btn" data-act="dup">نسخ</button>
      <button type="button" class="occ-btn is-danger" data-act="del">حذف</button>
    </div>
  </div></article>`;
}
function render() {
  const root = $('occRoot'); if (!root) return;
  const order = { active: 0, scheduled: 1, disabled: 2, ended: 3 };
  const sorted = [...list].sort((a, b) => order[statusOf(a)] - order[statusOf(b)] || (new Date(a.startsAt || 0) - new Date(b.startsAt || 0)));
  const nAct = list.filter(o => statusOf(o) === 'active').length;
  root.innerHTML = `
  ${migrated ? '<div class="occ-note">نقلنا إعدادات البانر والتأثير الحالية لقائمة المناسبات تحت. راجعها واضغط «حفظ المناسبات» عشان تتثبّت.</div>' : ''}
  <div class="occ-top"><div><strong>${list.length ? `${list.length} مناسبة` : 'لسه مفيش مناسبات'}</strong><small>${nAct ? `${nAct} شغالة الآن` : 'مفيش مناسبة شغالة الآن'}</small></div>
    <div class="occ-add"><button type="button" class="occ-btn is-main" data-act="addmenu" aria-expanded="false">+ مناسبة جديدة</button></div></div>
  <div class="occ-presets" id="occPresets" hidden>${PRESETS.map(p => `<button type="button" data-preset="${p.key}"><span>${p.icon}</span>${p.name}</button>`).join('')}</div>
  <div class="occ-list">${sorted.length ? sorted.map(card).join('') : '<p class="occ-empty">اختار مناسبة جاهزة من «+ مناسبة جديدة» وعدّل عليها. لو جهّزت أكتر من مناسبة، كل واحدة تشتغل في موعدها.</p>'}</div>
  <p class="occ-hint">لو أكتر من مناسبة شغالة في نفس الوقت، بتظهر اللي بدأت آخر واحدة (واحد بانر وواحد تأثير في نفس الوقت).</p>
  <div class="occ-savebar ${dirty ? 'is-dirty' : ''}"><span>${dirty ? 'فيه تعديلات لم تُحفظ' : 'كل التعديلات محفوظة'}</span>
    <div><button type="button" class="occ-btn" data-act="revert" ${dirty ? '' : 'disabled'}>تراجع</button><button type="button" class="occ-btn is-main" data-act="save" ${dirty ? '' : 'disabled'}>حفظ المناسبات</button></div></div>`;
}
function setDirty() { dirty = true; const b = document.querySelector('#occRoot .occ-savebar'); if (b) { b.classList.add('is-dirty'); b.querySelector('span').textContent = 'فيه تعديلات لم تُحفظ'; b.querySelectorAll('button').forEach(x => x.disabled = false); } }
const find = el => { const c = el.closest('.occ-card'); return c ? list.find(o => o.id === c.dataset.id) : null; };
function refreshCard(o) { const c = document.querySelector(`.occ-card[data-id="${o.id}"]`); if (c) { c.outerHTML = card(o); } }

function addPreset(key) {
  const p = PRESETS.find(x => x.key === key) || PRESETS[PRESETS.length - 1];
  const copy = (window.OccasionFX && OccasionFX.THEMES[p.key] && OccasionFX.THEMES[p.key].copy) || { text: '', btn: 'تسوق الآن', msg: '' };
  const [s, e] = p.range ? nextRange(...p.range) : ['', ''];
  const o = { id: newId(), preset: p.key, theme: p.key, name: p.name, enabled: Boolean(s && e), startsAt: toISO(s), endsAt: toISO(e), bannerEnabled: Boolean(copy.text), bannerText: copy.text, buttonText: copy.btn || 'تسوق الآن', link: '/products', image: '', effect: p.effect, intensity: 'medium', message: copy.msg || '' };
  list.push(o); open.add(o.id); setDirtyAndRender();
  toast(s ? 'اتضافت المناسبة بتواريخ مقترحة. راجعها واضغط حفظ.' : 'اتضافت. حدّد التواريخ وفعّلها، وبعدين احفظ.');
}
function setDirtyAndRender() { dirty = true; render(); }

function preview(o) {
  document.getElementById('occSeasonPreview')?.remove();
  if (o.effect === 'off') return toast('اختار نوع التأثير الأول');
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return toast('Reduce Motion مفعّل على جهازك، فالتأثير لا يعمل (نفس سلوك الموقع)');
  const sym = { snow: ['❄', '❅', '✦'], hearts: ['❤', '♡', '💗'], spring: ['🌸', '✿', '🌼'], autumn: ['🍂', '🍁', '🍃'], ramadan: ['🌙', '✦', '★', '✨'], eid: ['✨', '★', '🎊', '✦'], confetti: ['●', '■', '▲', '✦'] }[o.effect] || ['✦'];
  const fx = window.OccasionFX, t = themeOf(o), themed = Boolean(fx && t);
  const n = { low: 14, medium: 24, high: 36 }[o.intensity] || 24, layer = document.createElement('div'); layer.id = 'occSeasonPreview';
  layer.className = themed ? `occ-fx-layer occ-fx-preview occ-theme-${t}` : 'occ-fx';
  layer.setAttribute('aria-hidden', 'true');
  if (themed) { fx.spawn(layer, t, n); }
  else { for (let i = 0; i < n; i++) { const el = document.createElement('i'); el.textContent = sym[i % sym.length]; el.style.left = `${(i * 37) % 100}%`; el.style.animationDelay = `-${(i % 10) * .37}s`; el.style.animationDuration = `${4 + (i % 5)}s`; layer.appendChild(el); } }
  if (o.message) { const m = document.createElement('div'); m.className = 'occ-fx-msg' + (themed ? ` occ-greet occ-theme-${t}` : ''); m.textContent = o.message; layer.appendChild(m); }
  document.body.appendChild(layer); setTimeout(() => layer.remove(), 6000); toast('معاينة لمدة 6 ثوانٍ، مش لازم تحفظ');
}

async function save() {
  for (const o of list) {
    if (o.startsAt && o.endsAt && new Date(o.endsAt) < new Date(o.startsAt)) return toast(`⚠️ تاريخ النهاية قبل البداية في «${o.name}»`);
    if (o.bannerEnabled && !String(o.bannerText || '').trim()) return toast(`⚠️ اكتب نص البانر في «${o.name}» أو أوقف البانر`);
  }
  const fd = new FormData();
  fd.append('occasions', JSON.stringify(list.map(o => ({ ...o, startsAt: o.startsAt || '', endsAt: o.endsAt || '' }))));
  try {
    for (const [id, f] of files) {
      const { file } = window.TechImageOptimizer ? await window.TechImageOptimizer.optimizeFile(f.file, { maxDimension: 1920, quality: .82 }) : { file: f.file };
      fd.append('occasionImage_' + id, file);
    }
    const r = await (window.adminFetch || fetch)('/api/settings', { method: 'POST', body: fd });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.message || 'فشل الحفظ');
    dirty = false; loaded = false; migrated = false; files = new Map();
    window.loadOccasions(d); toast('✅ تم حفظ المناسبات');
    if (window.loadDashboard) window.loadDashboard();
  } catch (e) { toast('❌ ' + e.message); }
}

document.addEventListener('click', ev => {
  const root = $('occRoot'); if (!root || !root.contains(ev.target)) return;
  const pb = ev.target.closest('[data-preset]'); if (pb) { addPreset(pb.dataset.preset); return; }
  const b = ev.target.closest('[data-act]'); if (!b) return; const act = b.dataset.act, o = find(b);
  if (act === 'addmenu') { const m = $('occPresets'); m.hidden = !m.hidden; b.setAttribute('aria-expanded', String(!m.hidden)); }
  else if (act === 'toggle' && o) { open.has(o.id) ? open.delete(o.id) : open.add(o.id); const c = b.closest('.occ-card'); c.classList.toggle('is-open', open.has(o.id)); c.querySelector('.occ-body').hidden = !open.has(o.id); b.setAttribute('aria-expanded', String(open.has(o.id))); }
  else if (act === 'dup' && o) { const c = { ...o, id: newId(), name: o.name + ' (نسخة)', enabled: false, imageFrom: o.image && !o.removeImage ? o.id : '', imagePublicId: '' }; if (files.has(o.id)) files.set(c.id, files.get(o.id)); list.push(c); open.add(c.id); setDirtyAndRender(); toast('اتعمل نسخة متوقفة. عدّل التواريخ وفعّلها.'); }
  else if (act === 'del' && o) { if (confirm(`حذف مناسبة «${o.name}»؟ الحذف يتثبّت بعد الضغط على حفظ.`)) { list = list.filter(x => x !== o); files.delete(o.id); setDirtyAndRender(); } }
  else if (act === 'rmimg' && o) { o.removeImage = true; o.image = ''; files.delete(o.id); setDirty(); refreshCard(o); }
  else if (act === 'preview' && o) preview(o);
  else if (act === 'save') save();
  else if (act === 'revert') { loaded = false; dirty = false; fetch('/api/settings', { cache: 'no-store' }).then(r => r.json()).then(s => window.loadOccasions(s)); }
});
function onEdit(ev) {
  const el = ev.target, k = el.dataset && el.dataset.k; if (!k || !$('occRoot')?.contains(el)) return; const o = find(el); if (!o) return;
  if (k === 'image') { const f = el.files && el.files[0]; if (!f) return; files.set(o.id, { file: f, url: URL.createObjectURL(f) }); o.removeImage = false; setDirty(); refreshCard(o); return; }
  if (el.type === 'checkbox') o[k] = el.checked; else if (k === 'startsAt' || k === 'endsAt') o[k] = toISO(el.value); else o[k] = el.value;
  setDirty();
  if (ev.type === 'change') { // refresh derived parts (badge, summary, preview, toggles)
    const c = el.closest('.occ-card'), st = STATUS[statusOf(o)];
    if (['enabled', 'startsAt', 'endsAt', 'bannerEnabled', 'effect', 'message', 'bannerText', 'buttonText', 'theme'].includes(k)) { const y = window.scrollY; refreshCard(o); window.scrollTo(0, y); }
    else if (c) { const bd = c.querySelector('.occ-badge'); bd.textContent = st[0]; }
  } else if (['bannerText', 'buttonText'].includes(k)) { const m = el.closest('.occ-card').querySelector('.occ-mock'); if (m) m.outerHTML = bannerMock(o, files.has(o.id) ? files.get(o.id).url : o.image); }
  else if (k === 'name') { const n = el.closest('.occ-card').querySelector('.occ-name strong'); if (n) n.textContent = o.name; }
}
document.addEventListener('input', onEdit); document.addEventListener('change', onEdit);
if (window.__occSettings) window.loadOccasions(window.__occSettings);
})();
