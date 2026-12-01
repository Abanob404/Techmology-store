/* v2.8 admin: programs and ready-made websites (add / edit / delete / reorder / hide / images). */
(() => {
'use strict';
let list = [], loaded = false, editing = null;
const $ = id => document.getElementById(id);
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const can = p => typeof window.hasPermission === 'function' && window.hasPermission(p);
const canSee = () => can('add_product') || can('edit_product') || can('delete_product');
const notify = (t, err = false) => { const b = $('progAdminNotice'); if (b) { b.textContent = t; b.classList.toggle('is-error', err); } };
async function api(url, opts = {}) {
  const f = window.adminFetch || window.fetch.bind(window);
  const r = await f(url, { ...opts, cache: 'no-store' }); let d = {}; try { d = await r.json(); } catch (_) {}
  if (!r.ok) throw new Error(d.message || 'حدث خطأ أثناء الاتصال'); return d;
}
const PLATS = [['windows', 'ويندوز'], ['android', 'أندرويد'], ['macos', 'ماك'], ['linux', 'لينكس'], ['ios', 'آيفون'], ['web', 'نسخة ويب']];
const dlOf = (p, k) => { const d = (p.downloads || []).find(x => x.platform === k); return d ? d.url : (k === 'windows' && !(p.downloads || []).length ? (p.downloadUrl || '') : ''); };
const localDT = iso => { if (!iso) return ''; const d = new Date(iso); if (isNaN(d)) return ''; const z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };
const TYPE = { software: 'برنامج', website: 'موقع جاهز' };
function renderList() {
  const box = $('progAdminItems');
  if (!list.length) { box.innerHTML = '<p>لسه مفيش برامج. اضغط «برنامج جديد» أو «موقع جاهز جديد».</p>'; return; }
  box.innerHTML = list.map((p, i) => `<div class="tech-prog-row ${p.hidden ? 'is-hidden' : ''}" data-id="${esc(p._id)}">
    ${p.images?.[0] ? `<img class="tech-prog-row-thumb" src="${esc(p.images[0].url)}" alt="">` : '<span class="tech-prog-row-thumb"></span>'}
    <div><strong>${esc(p.name)}<span class="tech-prog-tag">${TYPE[p.type] || 'برنامج'}</span>${p.hidden ? '<span class="tech-prog-tag">مخفي</span>' : ''}</strong>
      <small>/programs/${esc(p.slug)} • ${p.images?.length || 0} صور • ${(p.downloads || []).length || p.downloadUrl ? 'روابط تحميل: ' + ((p.downloads || []).length || 1) : 'بدون رابط تحميل'}${p.oldPrice > p.price && p.price ? ' • عرض' : ''}${p.downloadCount ? ' • ' + Number(p.downloadCount) + ' تحميل' : ''}</small></div>
    <div class="tech-prog-row-actions">
      <button type="button" data-act="up" title="لأعلى" ${i === 0 || !can('edit_product') ? 'disabled' : ''}>↑</button>
      <button type="button" data-act="down" title="لأسفل" ${i === list.length - 1 || !can('edit_product') ? 'disabled' : ''}>↓</button>
      ${can('edit_product') ? `<button type="button" data-act="hide">${p.hidden ? 'إظهار' : 'إخفاء'}</button><button type="button" data-act="edit">تعديل</button>` : ''}
      ${can('delete_product') ? '<button type="button" data-act="delete" class="is-danger">حذف</button>' : ''}
    </div></div>`).join('');
}
async function load(force = false) {
  if (!canSee() || (loaded && !force)) return;
  notify('جاري تحميل البرامج...');
  try { list = await api('/api/admin/programs'); loaded = true; renderList(); notify('جاهز. اضغط «تعديل» على أي برنامج لتغيير بياناته وصوره.'); }
  catch (e) { notify(e.message, true); }
}
const field = (id, label, val, { type = 'text', max = 200, hint = '', wide = false, ph = '', dir = '' } = {}) =>
  `<label class="${wide ? 'tech-catalog-wide' : ''}">${label}${hint ? ` <small>${hint}</small>` : ''}<input id="${id}" type="${type}" maxlength="${max}" value="${esc(val)}" placeholder="${esc(ph)}" ${dir ? `dir="${dir}"` : ''}></label>`;
const area = (id, label, val, rows, max, hint = '') => `<label class="tech-catalog-wide">${label}${hint ? ` <small>${hint}</small>` : ''}<textarea id="${id}" rows="${rows}" maxlength="${max}">${esc(val)}</textarea></label>`;
function openEditor(p) {
  editing = JSON.parse(JSON.stringify(p));
  const isSw = editing.type !== 'website', isNew = !editing._id, f = $('progAdminEditor');
  f.hidden = false; $('progAdminList').hidden = true;
  f.innerHTML = `<h3>${isNew ? 'إضافة' : 'تعديل'} ${isSw ? 'برنامج' : 'موقع جاهز'}</h3>
  <div class="tech-catalog-form-grid">
    ${field('pgName', 'الاسم *', editing.name, { max: 100 })}
    <label>النوع<select id="pgType"><option value="software" ${isSw ? 'selected' : ''}>برنامج</option><option value="website" ${!isSw ? 'selected' : ''}>موقع جاهز</option></select></label>
    ${field('pgTagline', 'جملة تعريفية قصيرة', editing.tagline, { max: 200, wide: true })}
    ${area('pgDescription', 'الوصف', editing.description, 4, 3000)}
    ${area('pgFeatures', 'المميزات', (editing.features || []).join('\n'), 8, 6600, '(كل ميزة في سطر)')}
    ${area('pgRequirements', 'متطلبات التشغيل', editing.requirements, 2, 600, '(سيبها فاضية لو مش متأكد)')}
    ${field('pgPrice', 'السعر (نص حر)', editing.priceText, { max: 80, ph: 'مثال: مجاني (اختياري، بيظهر لو مفيش سعر رقم)' })}
    <div class="tech-prog-sub">العرض والسعر قبل وبعد</div>
    ${field('pgNewPrice', 'السعر الحالي (رقم بالجنيه)', editing.price || '', { type: 'number', max: 12, dir: 'ltr', ph: '1500' })}
    ${field('pgOldPrice', 'السعر القديم (هيظهر متشطب)', editing.oldPrice || '', { type: 'number', max: 12, dir: 'ltr', ph: '2500', hint: '(لازم يكون أكبر من الحالي، والخصم % بيتحسب لوحده)' })}
    ${field('pgOfferLabel', 'شارة العرض', editing.offerLabel, { max: 40, ph: 'مثال: عرض الجمعة البيضاء' })}
    <label>ينتهي العرض في <small>(اختياري، بيظهر عداد تنازلي. بعد الوقت ده العرض والكود بيختفوا لوحدهم)</small><input id="pgOfferEnds" type="datetime-local" value="${esc(localDT(editing.offerEndsAt))}" dir="ltr"></label>
    ${field('pgCoupon', 'كود الخصم', editing.couponCode, { max: 30, dir: 'ltr', ph: 'TECH20', hint: '(بيظهر للعميل وبيتضاف لرسالة الواتساب)' })}
    ${field('pgCouponPct', 'نسبة كود الخصم %', editing.couponPercent || '', { type: 'number', max: 5, dir: 'ltr', ph: '20' })}
    ${field('pgCouponNote', 'ملاحظة الكود', editing.couponNote, { max: 120, wide: true, ph: 'مثال: يطبق عند التواصل على واتساب' })}
    ${area('pgBadges', 'نقاط تسويقية قصيرة', (editing.badges || []).join('\n'), 3, 500, '(كل نقطة في سطر، مثال: دعم فني، تحديثات مجانية، ضمان تجربة)')}
    ${field('pgSlug', 'الرابط المختصر', editing.slug || '', { max: 60, dir: 'ltr', ph: 'technology-pos', hint: '(إنجليزي، اختياري)' })}
    <div class="tech-prog-sub">التجربة والتحميل</div>
    ${field('pgTrialText', 'نص النسخة التجريبية', editing.trialText, { max: 300, wide: true, ph: 'مثال: 3 أيام على جهاز واحد' })}
    ${field('pgTrialUser', 'يوزر التجربة', editing.trialUsername, { max: 80, dir: 'ltr', hint: '(يظهر للعملاء في صفحة البرنامج)' })}
    ${field('pgTrialPass', 'باسورد التجربة', editing.trialPassword, { max: 80, dir: 'ltr', hint: '(يظهر للعملاء، استخدم حساب تجربة فقط)' })}
    ${field('pgTrialCode', 'كود التجربة', editing.trialCode, { max: 80, dir: 'ltr', hint: '(يظهر للعملاء، سيبه فاضي لو مش عايز تعرضه)' })}
    ${PLATS.map(([k, l]) => field('pgDl_' + k, 'تحميل ' + l, dlOf(editing, k), { type: 'url', max: 1000, dir: 'ltr', wide: true, ph: 'https://github.com/.../releases/download/.../file', hint: '(لازم يبدأ التحميل مباشرة. فاضي = الزر مش بيظهر)' })).join('')}
    ${field('pgDemoUrl', 'رابط المعاينة / الموقع', editing.demoUrl, { type: 'url', max: 1000, dir: 'ltr', wide: true, ph: 'https://...', hint: '(للمواقع الجاهزة: زر معاينة)' })}
    ${field('pgVideoUrl', 'رابط فيديو يوتيوب', editing.videoUrl, { type: 'url', max: 300, dir: 'ltr', wide: true, ph: 'https://www.youtube.com/watch?v=...' })}
    <div class="tech-prog-sub">نصوص الأزرار</div>
    ${field('pgDlBtn', 'زر التحميل', editing.downloadButtonText, { max: 60 })}
    ${field('pgWaBtn', 'زر واتساب', editing.whatsappButtonText, { max: 60 })}
    ${field('pgVideoBtn', 'عنوان الفيديو', editing.videoButtonText, { max: 60 })}
    ${field('pgWaMsg', 'رسالة الواتساب الجاهزة', editing.whatsappMessage, { max: 400 })}
    <label class="tech-catalog-check"><input type="checkbox" id="pgHidden" ${editing.hidden ? 'checked' : ''}> مخفي عن العملاء</label>
    <div class="tech-prog-sub">الصور (الأولى هي الغلاف) <small>الحذف والإضافة والترتيب بيتطبقوا لما تضغط «${isNew ? 'إضافة' : 'حفظ التعديلات'}»</small></div>
    <div class="tech-prog-imgs" id="pgImages"></div>
    <div class="tech-prog-img-add">
      <input type="url" id="pgImgUrl" dir="ltr" placeholder="https://... رابط صورة" aria-label="رابط صورة">
      <button type="button" data-act="img-url">إضافة بالرابط</button>
      <button type="button" data-act="img-upload">رفع صورة من الجهاز</button>
      <input type="file" id="pgImgFile" accept="image/png,image/jpeg,image/webp" multiple hidden>
    </div>
    <div class="tech-prog-actions-bar"><button type="button" data-act="cancel">إلغاء</button><button type="submit" class="is-main" id="pgSave">${isNew ? 'إضافة' : 'حفظ التعديلات'}</button></div>
  </div>`;
  renderImages(); f.scrollIntoView({ block: 'start' });
}
function renderImages() {
  const box = $('pgImages'); if (!box) return;
  box.innerHTML = (editing.images || []).length ? editing.images.map((im, i) => `<div class="tech-prog-img-row" data-i="${i}"><img src="${esc(im.preview || im.url)}" alt=""><code>${im.file ? 'صورة جديدة: ' + esc(im.file.name) + ' (هتترفع عند الحفظ)' : esc(im.url)}</code><div><button type="button" data-act="img-up" ${i === 0 ? 'disabled' : ''}>↑</button> <button type="button" data-act="img-down" ${i === editing.images.length - 1 ? 'disabled' : ''}>↓</button> <button type="button" data-act="img-del" class="is-danger">حذف</button></div></div>`).join('') : '<p>مفيش صور لسه.</p>';
}
function collect() {
  const v = id => $(id).value;
  return { name: v('pgName'), type: v('pgType'), tagline: v('pgTagline'), description: v('pgDescription'), features: v('pgFeatures').split('\n').map(x => x.trim()).filter(Boolean),
    requirements: v('pgRequirements'), priceText: v('pgPrice'), slug: v('pgSlug'), trialText: v('pgTrialText'), trialCode: v('pgTrialCode'), trialUsername: v('pgTrialUser'), trialPassword: v('pgTrialPass'), price: v('pgNewPrice'), oldPrice: v('pgOldPrice'), offerLabel: v('pgOfferLabel'), offerEndsAt: v('pgOfferEnds') ? new Date(v('pgOfferEnds')).toISOString() : '', couponCode: v('pgCoupon'), couponPercent: v('pgCouponPct'), couponNote: v('pgCouponNote'), badges: v('pgBadges').split('\n').map(x => x.trim()).filter(Boolean), downloadUrl: '', downloads: PLATS.map(([k]) => ({ platform: k, url: v('pgDl_' + k).trim(), label: '' })).filter(d => d.url), demoUrl: v('pgDemoUrl'), videoUrl: v('pgVideoUrl'),
    downloadButtonText: v('pgDlBtn'), whatsappButtonText: v('pgWaBtn'), videoButtonText: v('pgVideoBtn'), whatsappMessage: v('pgWaMsg'), hidden: $('pgHidden').checked, images: (editing.images || []).map(im => im.file ? { newIndex: editing.images.filter(x => x.file).indexOf(im) } : { url: im.url }) };
}
function closeEditor() { editing = null; $('progAdminEditor').hidden = true; $('progAdminEditor').innerHTML = ''; $('progAdminList').hidden = false; }
async function save(ev) {
  ev.preventDefault(); if (!editing) return;
  const btn = $('pgSave'); btn.disabled = true; const label = btn.textContent; btn.textContent = 'جاري الحفظ...';
  try {
    const body = collect(); if (!body.slug) delete body.slug;
    const isNew = !editing._id;
    const fd = new FormData(); fd.append('data', JSON.stringify(body));
    (editing.images || []).filter(im => im.file).forEach(im => fd.append('images', im.file));
    const saved = await api(isNew ? '/api/admin/programs' : '/api/admin/programs/' + editing._id, { method: isNew ? 'POST' : 'PUT', body: fd });
    await load(true); closeEditor(); notify(isNew ? '✓ تم إضافة البرنامج بصوره.' : '✓ تم الحفظ. افتح المعاينة لرؤية الصفحة.');
  } catch (e) { notify(e.message, true); btn.disabled = false; btn.textContent = label; $('progAdminNotice').scrollIntoView({ block: 'center' }); }
}
async function rowAction(act, id) {
  const i = list.findIndex(p => p._id === id), p = list[i]; if (!p) return;
  try {
    if (act === 'edit') return openEditor(p);
    if (act === 'hide') { await api('/api/admin/programs/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hidden: !p.hidden }) }); }
    else if (act === 'delete') { if (!confirm(`حذف «${p.name}» نهائيًا؟ الصور المرفوعة هتتحذف كمان.`)) return; await api('/api/admin/programs/' + id, { method: 'DELETE' }); }
    else if (act === 'up' || act === 'down') {
      const j = i + (act === 'up' ? -1 : 1); if (j < 0 || j >= list.length) return;
      const ids = list.map(x => x._id); [ids[i], ids[j]] = [ids[j], ids[i]];
      await api('/api/admin/programs/reorder', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
    }
    await load(true);
  } catch (e) { notify(e.message, true); }
}
async function editorAction(act, row) {
  const i = row ? Number(row.dataset.i) : -1, imgs = editing.images;
  if (act === 'cancel') return closeEditor();
  if (act === 'img-up' && i > 0) [imgs[i - 1], imgs[i]] = [imgs[i], imgs[i - 1]];
  else if (act === 'img-down' && i < imgs.length - 1) [imgs[i + 1], imgs[i]] = [imgs[i], imgs[i + 1]];
  else if (act === 'img-del') imgs.splice(i, 1);
  else if (act === 'img-url') {
    const u = $('pgImgUrl').value.trim(); if (!u) return;
    if (!/^https:\/\//i.test(u)) return notify('رابط الصورة لازم يبدأ بـ https://', true);
    imgs.push({ url: u, publicId: '' }); $('pgImgUrl').value = '';
  } else if (act === 'img-upload') return $('pgImgFile').click();
  renderImages();
}
async function uploadFiles(input) {
  if (!editing || !input.files.length) return;
  notify('جاري تجهيز الصور...');
  try {
    let files = [...input.files];
    if (window.TechImageOptimizer?.optimizeFiles) {
      // Same compression step the product images use: WebP, max 1600px, quality 0.80.
      const out = await window.TechImageOptimizer.optimizeFiles(files, { maxDimension: 1600, quality: .80, onProgress: m => notify(m) });
      files = out.map(r => r.file);
    }
    const staged = (editing.images || []).filter(im => im.file).length;
    if ((editing.images || []).length + files.length > 20) throw new Error('الحد الأقصى 20 صورة');
    if (staged + files.length > 12) throw new Error('الحد الأقصى 12 صورة جديدة في الحفظ الواحد');
    const urls = await Promise.all(files.map(f => new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => res(''); r.readAsDataURL(f); })));
    files.forEach((f, k) => editing.images.push({ url: '', publicId: '', file: f, preview: urls[k] }));
    renderImages(); notify(`✓ تمت إضافة ${files.length} صورة. اضغط «${editing._id ? 'حفظ التعديلات' : 'إضافة'}» لرفعها.`);
  } catch (e) { notify(e.message, true); } finally { input.value = ''; }
}
function emptyProgram(type) { return { type, name: '', tagline: '', description: '', features: [], requirements: '', priceText: '', trialText: '', trialCode: '', trialUsername: '', trialPassword: '', price: '', oldPrice: '', offerLabel: '', offerEndsAt: null, couponCode: '', couponPercent: '', couponNote: '', badges: [], downloads: [], downloadUrl: '', demoUrl: '', videoUrl: '', downloadButtonText: type === 'website' ? '' : 'تحميل', whatsappButtonText: type === 'website' ? 'اطلب موقع زي ده على واتساب' : 'اطلب على واتساب', videoButtonText: '', whatsappMessage: '', hidden: false, images: [] }; }
function boot() {
  const tab = $('tab-programs'); if (!tab) return;
  const show = () => { tab.style.display = canSee() ? 'flex' : 'none'; };
  const before = window.switchTab;
  if (typeof before === 'function') window.switchTab = function (name, ...a) { const r = before(name, ...a); show(); if (name === 'programs') load(); return r; };
  show();
  $('progAddSoftware').addEventListener('click', () => can('add_product') ? openEditor(emptyProgram('software')) : notify('ليس لديك صلاحية الإضافة', true));
  $('progAddWebsite').addEventListener('click', () => can('add_product') ? openEditor(emptyProgram('website')) : notify('ليس لديك صلاحية الإضافة', true));
  $('progAdminItems').addEventListener('click', e => { const b = e.target.closest('button[data-act]'); if (b) rowAction(b.dataset.act, b.closest('.tech-prog-row').dataset.id); });
  const form = $('progAdminEditor');
  form.addEventListener('click', e => { const b = e.target.closest('button[data-act]'); if (b) editorAction(b.dataset.act, b.closest('.tech-prog-img-row')); });
  form.addEventListener('change', e => { if (e.target.id === 'pgImgFile') uploadFiles(e.target); });
  form.addEventListener('submit', save);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
