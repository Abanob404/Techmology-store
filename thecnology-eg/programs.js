/* Technology Store v2.8: public programs and ready-made websites (list + detail). All data is rendered with DOM text nodes. */
(() => {
'use strict';
const byId = id => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const TYPE_LABEL = { software: 'برنامج', website: 'موقع جاهز' };
const WA_ICON = '💬';
async function api(url) { const r = await fetch(url, { cache: 'no-store' }); let d = {}; try { d = await r.json(); } catch (_) {} if (!r.ok) throw Object.assign(new Error(d.message || 'تعذر الاتصال بالخادم'), { status: r.status }); return d; }
function showError(msg) { const b = byId('progError'); if (!b) return; b.textContent = msg || ''; b.hidden = !msg; }
function setupNav() {
  let timer;
  const go = term => { if (term) location.href = '/products?q=' + encodeURIComponent(term); };
  window.searchProducts = () => { clearTimeout(timer); const i = document.activeElement?.matches('input[placeholder="ابحث في الكتالوج..."]') ? document.activeElement : byId('searchInput'); const t = String(i?.value || '').trim(); if (t) timer = setTimeout(() => go(t), 1100); };
  document.querySelectorAll('input[placeholder="ابحث في الكتالوج..."]').forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); go(i.value.trim()); } }));
  window.toggleTheme = () => { const d = document.documentElement.classList.toggle('dark'); try { localStorage.setItem('theme', d ? 'dark' : 'light'); } catch (_) {} };
  const m = byId('mobileMenu'), b = byId('mobileMenuBtn');
  b?.setAttribute('aria-expanded', 'false');
  b?.addEventListener('click', () => { if (!m) return; const open = m.classList.toggle('hidden') === false; m.classList.toggle('flex', open); b.setAttribute('aria-expanded', String(open)); });
}
function btn(href, cls, text, attrs = {}) { const a = el('a', 'tech-prog-btn ' + cls, text); a.href = href; Object.entries(attrs).forEach(([k, v]) => a.setAttribute(k, v)); return a; }
const fmt = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ج.م';
const PLAT_ICON = { windows: '🪟', android: '🤖', macos: '🍎', linux: '🐧', ios: '📱', web: '🌐' };
function priceBlock(p, big) {
  const box = el('div', 'tech-prog-pricebox' + (big ? ' is-big' : ''));
  if (p.price > 0) {
    box.append(el('strong', 'tech-prog-newprice', fmt(p.price)));
    if (p.oldPrice > p.price) { box.append(el('del', 'tech-prog-oldprice', fmt(p.oldPrice))); if (p.discountPercent) box.append(el('span', 'tech-prog-discount', 'خصم ' + p.discountPercent + '%')); }
  } else if (p.priceText) box.append(el('strong', 'tech-prog-newprice', p.priceText));
  return box.children.length ? box : null;
}
function countdown(iso) {
  const end = new Date(iso).getTime(); const box = el('div', 'tech-prog-countdown'); box.append(el('span', '', 'العرض ينتهي بعد'));
  const t = el('b', ''); t.dir = 'ltr'; box.append(t);
  const tick = () => { const ms = end - Date.now(); if (ms <= 0) { clearInterval(h); box.replaceChildren(el('span', '', 'انتهى العرض. حدّث الصفحة.')); return; }
    const d = Math.floor(ms / 864e5), hh = Math.floor(ms % 864e5 / 36e5), m = Math.floor(ms % 36e5 / 6e4), sec = Math.floor(ms % 6e4 / 1e3);
    t.textContent = (d ? d + 'd ' : '') + String(hh).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0'); };
  const h = setInterval(tick, 1000); tick(); return box;
}
function couponBox(p) {
  const c = el('div', 'tech-prog-coupon'); c.append(el('span', '', 'كود خصم' + (p.couponPercent ? ' ' + p.couponPercent + '%' : '') + (p.couponNote ? ' - ' + p.couponNote : '')));
  const code = el('code', '', p.couponCode); code.dir = 'ltr'; const b = el('button', 'tech-prog-copy', 'نسخ'); b.type = 'button';
  b.addEventListener('click', async () => { try { await navigator.clipboard.writeText(p.couponCode); b.textContent = 'تم النسخ ✓'; } catch (_) { const r = document.createRange(); r.selectNodeContents(code); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); b.textContent = 'اضغط نسخ يدويًا'; } setTimeout(() => { b.textContent = 'نسخ'; }, 2000); });
  c.append(code, b); return c;
}
/* ---------- image URLs (single swap point for an external image host) ----------
   Local seed images (/assets/programs/**.jpg) have pre-made WebP sizes next to them: name-240/480/960/full.webp.
   Cloudinary URLs are resized on the fly. Any other URL is used as is.
   To move images to another host later, change only imgVariant() below. */
const IMG_W = [240, 480, 960];
function imgVariant(url, w) {
  if (typeof url !== 'string') return url;
  const local = url.match(/^(\/assets\/programs\/.+)\.jpg$/i);
  if (local) return local[1] + '-' + (w && w <= 960 ? w : 'full') + '.webp';
  if (/^https:\/\/res\.cloudinary\.com\/.+\/image\/upload\//.test(url) && !/\/upload\/[^/]*(w_|f_auto)/.test(url)) return url.replace('/image/upload/', '/image/upload/f_auto,q_auto,' + (w ? 'w_' + w + ',c_limit/' : ''));
  return url;
}
function imgSrcset(url, widths) { const a = widths.map(w => imgVariant(url, w) + ' ' + w + 'w'); return new Set(a.map(x => x.split(' ')[0])).size > 1 ? a.join(', ') : ''; }
function fallbackToOriginal(img, url) { img.dataset.orig = url; if (img.dataset.fbl) return; img.dataset.fbl = '1'; img.addEventListener('error', () => { if (img.dataset.fb || !img.dataset.orig) return; img.dataset.fb = '1'; img.removeAttribute('srcset'); img.src = img.dataset.orig; }); }
function setImg(img, url, widths, sizes, opts = {}) {
  fallbackToOriginal(img, url);
  const ss = imgSrcset(url, widths); if (ss) { img.srcset = ss; img.sizes = sizes; }
  img.src = imgVariant(url, widths[widths.length - 1]);
  img.width = opts.w || 1280; img.height = opts.h || 720; img.decoding = 'async';
  if (opts.eager) { img.loading = 'eager'; img.fetchPriority = 'high'; } else img.loading = 'lazy';
}
/* ---------- list ---------- */
function card(p, idx) {
  const a = el('article', 'tech-prog-card');
  const link = el('a', 'tech-prog-card-img'); link.href = '/programs/' + encodeURIComponent(p.slug); link.setAttribute('aria-label', p.name);
  if (p.images[0]) { const img = el('img'); img.alt = p.name; setImg(img, p.images[0], [480, 960], '(min-width:1024px) 400px, (min-width:640px) 48vw, 92vw', { w: 960, h: 540, eager: idx === 0 }); link.append(img); } else link.append(el('span', 'tech-prog-noimg', '🖥️'));
  const body = el('div', 'tech-prog-card-body');
  const bw = el('div', 'tech-prog-badges'); bw.append(el('span', 'tech-prog-badge', TYPE_LABEL[p.type] || 'برنامج')); if (p.offerLabel) bw.append(el('span', 'tech-prog-offer', p.offerLabel)); else if (p.discountPercent) bw.append(el('span', 'tech-prog-offer', 'خصم ' + p.discountPercent + '%')); body.append(bw);
  const h = el('h2'); const hl = el('a', '', p.name); hl.href = link.href; h.append(hl); body.append(h);
  if (p.tagline) body.append(el('p', 'tech-prog-tagline', p.tagline));
  const meta = el('div', 'tech-prog-card-meta');
  const pb = priceBlock(p, false); if (pb) meta.append(pb);
  if (p.trialText) meta.append(el('span', '', 'تجربة مجانية'));
  if (meta.children.length) body.append(meta);
  const actions = el('div', 'tech-prog-card-actions');
  actions.append(btn(link.href, 'is-primary', 'التفاصيل والصور'));
  if (p.type === 'software' && p.downloads.length === 1) actions.append(btn('/api/programs/' + encodeURIComponent(p.slug) + '/download?p=' + p.downloads[0].platform, 'is-ghost', p.downloads[0].label, { rel: 'noopener' }));
  const cardShare = el('button', 'tech-prog-btn is-ghost', 'مشاركة'); cardShare.type = 'button';
  cardShare.addEventListener('click', (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    const url = location.origin + '/programs/' + encodeURIComponent(p.slug);
    if (window.TechShare && window.TechShare.open) { window.TechShare.open({ url, title: p.name, subtitle: 'مشاركة الرابط' }); return; }
    try { navigator.clipboard.writeText(url); } catch (_) {}
  });
  actions.append(cardShare);
  body.append(actions);
  a.append(link, body); return a;
}
async function initList() {
  const grid = byId('progGrid'); let all = [], type = 'all';
  const draw = () => {
    grid.replaceChildren(); const list = all.filter(p => type === 'all' || p.type === type);
    if (!list.length) { grid.append(el('p', 'tech-prog-muted', all.length ? 'مفيش حاجة في القسم ده لسه.' : 'هنضيف برامج ومواقع قريبًا.')); return; }
    list.forEach((p, i) => grid.append(card(p, i)));
  };
  document.querySelectorAll('.tech-prog-tabs button').forEach(b => b.addEventListener('click', () => {
    type = b.dataset.type; document.querySelectorAll('.tech-prog-tabs button').forEach(x => { const on = x === b; x.classList.toggle('is-active', on); x.setAttribute('aria-selected', String(on)); }); draw();
  }));
  try { let d; if (window.__progEarly) { try { const r = await window.__progEarly; if (r && r.ok) d = await r.json(); } catch (_) {} window.__progEarly = null; } all = (d || await api('/api/programs')).programs || []; draw(); } catch (e) { grid.replaceChildren(); showError(e.message + '. حاول تحديث الصفحة.'); }
}
/* ---------- detail ---------- */
function lightbox(images, start) {
  let i = start; const ov = el('div', 'tech-prog-lightbox'); ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
  const img = el('img'); const close = el('button', 'tech-prog-lb-close', '✕'); close.type = 'button'; close.setAttribute('aria-label', 'إغلاق');
  const prev = el('button', 'tech-prog-lb-nav is-next', '›'), next = el('button', 'tech-prog-lb-nav is-prev', '‹'); prev.type = next.type = 'button';
  prev.setAttribute('aria-label', 'التالية'); next.setAttribute('aria-label', 'السابقة');
  const show = () => { img.removeAttribute('srcset'); img.src = imgVariant(images[i]); img.onerror = () => { img.onerror = null; img.src = images[i]; }; };
  const step = d => { i = (i + d + images.length) % images.length; show(); };
  const shut = () => { document.removeEventListener('keydown', key); ov.remove(); };
  const key = e => { if (e.key === 'Escape') shut(); else if (e.key === 'ArrowLeft') step(1); else if (e.key === 'ArrowRight') step(-1); };
  close.addEventListener('click', shut); ov.addEventListener('click', e => { if (e.target === ov) shut(); });
  prev.addEventListener('click', () => step(1)); next.addEventListener('click', () => step(-1));
  document.addEventListener('keydown', key); ov.append(img, close); if (images.length > 1) ov.append(prev, next); show(); document.body.append(ov); close.focus();
}
function gallery(p) {
  const box = el('div', 'tech-prog-gallery');
  if (!p.images.length) { box.append(el('div', 'tech-prog-noimg is-big', '🖥️')); return box; }
  let cur = 0; const main = el('button', 'tech-prog-main'); main.type = 'button'; main.setAttribute('aria-label', 'تكبير الصورة');
  const mainImg = el('img'); mainImg.alt = p.name; main.append(mainImg); let firstMain = true;
  const thumbs = el('div', 'tech-prog-thumbs');
  const set = n => { cur = n; mainImg.removeAttribute('data-fb'); mainImg.removeAttribute('srcset'); setImg(mainImg, p.images[n], [480, 960], '(min-width:1024px) 640px, 94vw', { w: 960, h: 540, eager: firstMain }); firstMain = false; mainImg.alt = `${p.name} - صورة ${n + 1}`; thumbs.querySelectorAll('button').forEach((b, k) => b.classList.toggle('is-active', k === n)); };
  p.images.forEach((u, n) => { const b = el('button'); b.type = 'button'; b.setAttribute('aria-label', 'صورة ' + (n + 1)); const t = el('img'); t.alt = ''; setImg(t, u, [240, 480], '96px', { w: 240, h: 135 }); b.append(t); b.addEventListener('click', () => set(n)); thumbs.append(b); });
  main.addEventListener('click', () => lightbox(p.images, cur));
  box.append(main); if (p.images.length > 1) box.append(thumbs); set(0); return box;
}
function video(p) {
  const wrap = el('div', 'tech-prog-video');
  const play = el('button', 'tech-prog-video-play'); play.type = 'button'; play.setAttribute('aria-label', p.videoButtonText || 'تشغيل الفيديو');
  const th = el('img'); th.src = `https://i.ytimg.com/vi/${p.videoId}/hqdefault.jpg`; th.alt = ''; th.loading = 'lazy'; th.width = 480; th.height = 360; th.decoding = 'async';
  play.append(th, el('span', 'tech-prog-video-icon', '▶'));
  play.addEventListener('click', () => {
    const f = el('iframe'); f.src = `https://www.youtube-nocookie.com/embed/${p.videoId}?autoplay=1&rel=0`; f.title = p.name + ' - فيديو';
    f.allow = 'accelerometer; autoplay; encrypted-media; picture-in-picture; fullscreen'; f.allowFullscreen = true; f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    wrap.replaceChildren(f);
  });
  wrap.append(play); return wrap;
}
function section(title) { const s = el('section', 'tech-prog-section'); s.append(el('h2', '', title)); return s; }
async function initDetail() {
  const slug = decodeURIComponent((location.pathname.match(/^\/programs\/([^/?#]+)/) || [])[1] || new URLSearchParams(location.search).get('slug') || '').toLowerCase();
  const root = byId('progDetail');
  if (!slug) { showError('البرنامج غير موجود.'); return; }
  let p; try { p = await api('/api/programs/' + encodeURIComponent(slug)); } catch (e) { showError(e.status === 404 ? 'البرنامج ده غير موجود أو مش ظاهر دلوقتي.' : e.message); return; }
  document.title = `${p.name} | Technology Store`; byId('progCrumb').textContent = p.name;
  const desc = document.querySelector('meta[name="description"]'); if (desc) desc.content = (p.tagline || p.description || p.name).slice(0, 160);
  const canon = document.querySelector('link[rel="canonical"]'); if (canon) canon.href = location.origin + '/programs/' + encodeURIComponent(p.slug);
  const hdrShare = document.querySelector('.site-header [data-share]');
  if (hdrShare) { hdrShare.setAttribute('data-share-url', '/programs/' + encodeURIComponent(p.slug)); hdrShare.setAttribute('data-share-title', p.name); }
  root.replaceChildren();
  const top = el('div', 'tech-prog-top'); top.append(gallery(p));
  const info = el('div', 'tech-prog-info');
  const bw = el('div', 'tech-prog-badges'); bw.append(el('span', 'tech-prog-badge', TYPE_LABEL[p.type] || 'برنامج')); if (p.offerLabel) bw.append(el('span', 'tech-prog-offer', p.offerLabel));
  info.append(bw, el('h1', '', p.name));
  if (p.tagline) info.append(el('p', 'tech-prog-tagline', p.tagline));
  const pb = priceBlock(p, true); if (pb) { const pr = el('div', 'tech-prog-price'); pr.append(el('span', '', 'السعر'), pb); info.append(pr); }
  if (p.offerEndsAt) info.append(countdown(p.offerEndsAt));
  if (p.couponCode) info.append(couponBox(p));
  if (p.badges.length) { const bl = el('ul', 'tech-prog-chips'); p.badges.forEach(x => bl.append(el('li', '', '✓ ' + x))); info.append(bl); }
  const actions = el('div', 'tech-prog-actions');
  if (p.type === 'software') p.downloads.forEach((d, i) => actions.append(btn('/api/programs/' + encodeURIComponent(p.slug) + '/download?p=' + d.platform, i === 0 ? 'is-primary' : 'is-ghost', d.label, { rel: 'noopener', 'data-direct-download': '1', 'data-platform': d.platform })));
  if (p.demoUrl) actions.append(btn(p.demoUrl, 'is-primary', (p.type === 'website' ? 'معاينة الموقع' : 'عرض تجريبي'), { target: '_blank', rel: 'noopener noreferrer' }));
  actions.append(btn(p.whatsappUrl, 'is-wa', p.whatsappButtonText, { target: '_blank', rel: 'noopener noreferrer' }));
  const shareBtn = el('button', 'tech-prog-btn is-ghost', 'مشاركة الرابط'); shareBtn.type = 'button';
  shareBtn.addEventListener('click', async () => {
    const url = location.origin + '/programs/' + encodeURIComponent(p.slug);
    if (window.TechShare && window.TechShare.open) { window.TechShare.open({ url, title: p.name, subtitle: 'مشاركة الرابط' }); return; }
    if (navigator.share) { try { await navigator.share({ title: p.name, text: p.name, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(url); shareBtn.textContent = 'تم نسخ الرابط'; setTimeout(() => { shareBtn.textContent = 'مشاركة الرابط'; }, 2000); }
    catch (_) { window.prompt('انسخ الرابط:', url); }
  });
  actions.append(shareBtn);
  info.append(actions);
  if (p.type === 'software' && !p.downloads.length) info.append(el('p', 'tech-prog-note', 'رابط التحميل هيتضاف قريبًا. تواصل معانا على واتساب لو عايزه دلوقتي.'));
  if (p.trialText || p.trialCode || p.trialUsername || p.trialPassword) {
    const t = el('div', 'tech-prog-trial'); t.append(el('strong', '', 'النسخة التجريبية'));
    if (p.trialText) t.append(el('p', '', p.trialText));
    if (p.trialUsername || p.trialPassword) { const u = el('div', 'tech-prog-login'); [['اسم المستخدم', p.trialUsername], ['كلمة المرور', p.trialPassword]].forEach(([l, v]) => { if (!v) return; const r = el('p'); r.append(l + ': '); const c = el('code', '', v); c.dir = 'ltr'; r.append(c); u.append(r); }); t.append(u); }
    if (p.trialCode) { const c = el('p'); c.append('كود التجربة: '); const code = el('code', '', p.trialCode); code.dir = 'ltr'; c.append(code); t.append(c); }
    info.append(t);
  }
  top.append(info); root.append(top);
  if (p.description) { const s = section('نبذة'); s.append(el('p', 'tech-prog-desc', p.description)); root.append(s); }
  if (p.features.length) { const s = section('المميزات'); const ul = el('ul', 'tech-prog-features'); p.features.forEach(f => ul.append(el('li', '', f))); s.append(ul); root.append(s); }
  if (p.videoId) { const s = section(p.videoButtonText || 'الفيديو'); s.append(video(p)); const a = btn(p.videoUrl, 'is-ghost', 'فتح على يوتيوب', { target: '_blank', rel: 'noopener noreferrer' }); s.append(a); root.append(s); }
  if (p.requirements) { const s = section('متطلبات التشغيل'); s.append(el('p', 'tech-prog-desc', p.requirements)); root.append(s); }
  root.hidden = false;
}
function init() { setupNav(); if (byId('progGrid')) initList(); else if (byId('progDetail')) initDetail(); }
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
