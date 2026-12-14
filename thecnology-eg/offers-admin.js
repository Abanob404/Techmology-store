/* Technology Store — site offers. price stays owned by the POS; the site only owns the temporary
   offer price and its end date, and never writes price or stock from here. */
(() => {
  'use strict';
  const state = { products: [], offers: [], counts: { live: 0, suspended: 0 }, selected: new Set(), loaded: false, loading: false, query: '' };
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ج.م';
  const stamp = v => { const t = v ? new Date(v).getTime() : 0; return Number.isFinite(t) ? t : 0; };
  // Latin digits, day first, the way the store writes dates.
  const formatDate = t => {
    const d = new Date(t);
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
  };
  const STATUS = { live: 'نشط', no_end: 'بدون نهاية', expired: 'منتهي', suspended: 'موقوف' };

  function notice(text, isError) {
    const el = $('offersNotice'); if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('offers-notice--error', !!isError);
    el.style.color = isError ? '#a11a1a' : '';
  }
  function selectedIds() { return [...state.selected]; }
  function syncSelected() { const el = $('offersSelected'); if (el) el.textContent = `${state.selected.size} محدد`; }

  function renderPicker() {
    const box = $('offersPicker'); if (!box) return;
    const q = state.query.trim().toLowerCase();
    const rows = state.products.filter(p => !q || [p.title, p.category].some(v => String(v || '').toLowerCase().includes(q))).slice(0, 120);
    box.innerHTML = rows.map(p => {
      const id = esc(p._id);
      const offer = p.offerPrice > 0 ? `<span class="p">عرض: ${money(p.offerPrice)}</span>` : '';
      return `<label class="offers-pick"><input type="checkbox" value="${id}" ${state.selected.has(p._id) ? 'checked' : ''}>
        <span class="t" title="${esc(p.title)}">${esc(p.title)}</span>
        <span class="p">${money(p.price)}</span>${offer}</label>`;
    }).join('') || '<p class="offers-empty">لا توجد منتجات مطابقة.</p>';
    syncSelected();
  }

  function renderOffers() {
    const box = $('offersList'); if (!box) return;
    const now = Date.now();
    if (!state.offers.length) { box.innerHTML = '<p class="offers-empty">لا توجد عروض على الموقع حاليًا.</p>'; return; }
    box.innerHTML = state.offers.map(o => {
      const status = o.status;
      const ends = stamp(o.discountExpiresAt);
      const percent = o.price > 0 ? Math.round((1 - o.offerPrice / o.price) * 100) : 0;
      return `<div class="offers-row" data-id="${esc(o._id)}">
        <span class="name" title="${esc(o.title)}">${esc(o.title)}</span>
        <span class="num was">${money(o.price)}</span>
        <span class="num">${money(o.offerPrice)} <small>(${percent}%)</small></span>
        <span class="num">${ends ? formatDate(ends) : 'بدون نهاية'}</span>
        <span class="offers-badge offers-badge--${esc(status)}">${STATUS[status] || status}</span>
        <button type="button" data-stop="${esc(o._id)}">إيقاف</button>
      </div>`;
    }).join('');
  }

  function renderCounts() {
    const live = $('offersLiveCount'), suspended = $('offersSuspendedCount');
    if (live) live.textContent = String(state.counts.live || 0);
    if (suspended) suspended.textContent = String(state.counts.suspended || 0);
    const warn = $('offersWarning');
    if (warn) {
      const suspendedOffers = state.offers.filter(o => o.status === 'suspended');
      warn.hidden = !suspendedOffers.length;
      if (suspendedOffers.length) {
        warn.textContent = `تنبيه: ${suspendedOffers.length} عرض متوقف تلقائيًا لأن سعر الـ POS نزل إلى سعر العرض أو أقل. المنتج بيتبيع بسعر المنتج العادي، مش بسعر العرض. راجع السعر في الـ POS أو ارفع سعر العرض.`;
      }
    }
  }

  async function load(force) {
    if (state.loading) return;
    if (state.loaded && !force) { renderPicker(); renderOffers(); renderCounts(); return; }
    state.loading = true;
    notice('جاري تحميل المنتجات والعروض...');
    try {
      const res = await window.adminFetch('/api/admin/offers');
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
      state.products = Array.isArray(data.products) ? data.products : [];
      state.offers = Array.isArray(data.offers) ? data.offers : [];
      state.counts = { live: Number(data.live) || 0, suspended: Number(data.suspended) || 0 };
      state.loaded = true;
      renderPicker(); renderOffers(); renderCounts();
      notice('سعر المنتج مملوك للـ POS. العرض بيتطبق على الموقع بس، ولحد التاريخ اللي تحدده.');
    } catch (err) {
      notice('تعذر تحميل العروض: ' + err.message, true);
    } finally { state.loading = false; }
  }

  function readForm() {
    const mode = $('offersMode')?.value === 'fixed' ? 'fixed' : 'percent';
    const raw = $('offersValue')?.value;
    const value = Number(raw);
    if (!raw || !Number.isFinite(value) || value <= 0) { notice('اكتب قيمة الخصم الأول.', true); return null; }
    if (mode === 'percent' && !(value > 0 && value < 100)) { notice('النسبة لازم تكون بين 1 و99.', true); return null; }
    const endsRaw = $('offersEndsAt')?.value;
    if (!endsRaw) { notice('حدد تاريخ نهاية العرض.', true); return null; }
    const ends = new Date(endsRaw);
    if (!Number.isFinite(ends.getTime()) || ends.getTime() <= Date.now()) { notice('تاريخ النهاية لازم يكون في المستقبل.', true); return null; }
    return { mode, value, endsAt: ends.toISOString() };
  }

  async function submit(updates, label) {
    if (!updates.length) { notice('اختار منتج واحد على الأقل من القائمة.', true); return; }
    const buttons = [$('offersApply'), $('offersStop')];
    buttons.forEach(b => { if (b) b.disabled = true; });
    notice('جاري الحفظ...');
    try {
      const res = await window.adminFetch('/api/admin/offers', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
      const errors = Array.isArray(data.errors) ? data.errors : [];
      const done = Number(data.modified) || 0;
      notice(`${label}: تم على ${done} منتج${errors.length ? ` — ${errors.length} لم يتم: ${errors.slice(0, 3).map(e => e.message).join(' · ')}` : ''}`, errors.length > 0 && !done);
      state.selected.clear();
      await load(true);
    } catch (err) {
      notice('تعذر الحفظ: ' + err.message, true);
    } finally {
      buttons.forEach(b => { if (b) b.disabled = false; });
    }
  }

  function applyToSelected() {
    const form = readForm(); if (!form) return;
    const updates = selectedIds().map(id => ({ id, mode: form.mode, value: form.value, endsAt: form.endsAt }));
    submit(updates, 'تطبيق العرض');
  }
  function stopSelected() {
    const updates = selectedIds().map(id => ({ id, mode: 'clear' }));
    submit(updates, 'إيقاف العروض');
  }
  function stopOne(id) { submit([{ id, mode: 'clear' }], 'إيقاف العرض'); }

  function defaultEnds() {
    const el = $('offersEndsAt'); if (!el || el.value) return;
    const d = new Date(Date.now() + 7 * 86400000);
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    el.value = d.toISOString().slice(0, 16);
  }

  function boot() {
    if (!$('panel-offers')) return;
    $('offersApply')?.addEventListener('click', applyToSelected);
    $('offersStop')?.addEventListener('click', stopSelected);
    $('offersSearch')?.addEventListener('input', e => { state.query = e.target.value || ''; renderPicker(); });
    $('offersPicker')?.addEventListener('change', e => {
      const box = e.target.closest('input[type=checkbox]'); if (!box) return;
      if (box.checked) state.selected.add(box.value); else state.selected.delete(box.value);
      syncSelected();
    });
    $('offersList')?.addEventListener('click', e => {
      const btn = e.target.closest('button[data-stop]');
      if (btn) stopOne(btn.dataset.stop);
    });
    defaultEnds();
    // Load the first time the tab is opened, and refresh when it is opened again.
    if (typeof window.switchTab === 'function' && !window.switchTab.__offers) {
      const old = window.switchTab;
      const fn = function (name) {
        const r = old.apply(this, arguments);
        if (name === 'offers') setTimeout(() => load(true), 30);
        return r;
      };
      fn.__offers = true; window.switchTab = fn;
    }
  }
  window.loadAdminOffers = () => load(true);
  document.addEventListener('DOMContentLoaded', boot);
})();
