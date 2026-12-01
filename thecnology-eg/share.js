/* ============================================================
   TechShare — clean short links + QR share sheet (v2.9.10)
   Works on every public page. Depends only on the vendored
   qrcode encoder (/vendor/qrcode/qrcode.min.js), and degrades
   gracefully if it is missing (the QR block is simply hidden).
   ============================================================ */
(function () {
  'use strict';

  /* ---------- section slugs (MUST match server/index.js SECTION_META) ---------- */
  var SECTION_SLUG_BY_NAME = {
    'لاب توبات': 'laptops', 'لابتوب': 'laptops', 'لابتوبات': 'laptops', 'laptops': 'laptops',
    'تجميعات كمبيوتر': 'desktops', 'تجميعات': 'desktops', 'desktops': 'desktops', 'desktop': 'desktops',
    'شاشات': 'monitors', 'شاشة': 'monitors', 'monitors': 'monitors',
    'إكسسوارات': 'accessories', 'اكسسوارات': 'accessories', 'accessories': 'accessories', 'accessory': 'accessories',
    'شبكات': 'networking', 'شبكة': 'networking', 'networking': 'networking',
    'أنظمة مراقبة': 'surveillance', 'انظمة مراقبة': 'surveillance', 'مراقبة': 'surveillance',
    'كاميرات': 'surveillance', 'surveillance': 'surveillance'
  };
  var SECTION_KEY_BY_SLUG = {
    'laptops': 'Laptops', 'desktops': 'Desktops', 'monitors': 'Monitors',
    'accessories': 'Accessories', 'networking': 'Networking', 'surveillance': 'Surveillance'
  };
  var ARABIC_TO_LATIN = {
    'ا': 'a', 'أ': 'a', 'إ': 'e', 'آ': 'a', 'ء': '', 'ؤ': 'o', 'ئ': 'e', 'ب': 'b', 'ت': 't', 'ث': 'th',
    'ج': 'j', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 'sh', 'ص': 's',
    'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': '', 'غ': 'gh', 'ف': 'f', 'ق': 'q', 'ك': 'k', 'ل': 'l', 'م': 'm',
    'ن': 'n', 'ه': 'h', 'ة': 'a', 'و': 'w', 'ي': 'y', 'ى': 'a',
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9'
  };

  function slugifySectionName(name) {
    var raw = String(name || '').trim();
    if (!raw) return '';
    var lowered = raw.toLowerCase();
    if (raw === 'عروض' || raw === 'العروض' || lowered === 'offers') return 'offers';
    if (Object.prototype.hasOwnProperty.call(SECTION_SLUG_BY_NAME, raw)) return SECTION_SLUG_BY_NAME[raw];
    if (Object.prototype.hasOwnProperty.call(SECTION_SLUG_BY_NAME, lowered)) return SECTION_SLUG_BY_NAME[lowered];
    var base = raw.normalize('NFKC')
      .replace(/[ً-ٰٟـ]/g, '')
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .toLowerCase();
    var asciiOnly = base.replace(/[؀-ۿ]+/g, ' ');
    var latin = /[a-z]{2,}/.test(asciiOnly)
      ? asciiOnly
      : base.replace(/[؀-ۿ]/g, function (ch) { return ARABIC_TO_LATIN[ch] || ''; });
    var slug = latin.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-');
    if (slug.length > 40) slug = slug.slice(0, 40).replace(/-[^-]*$/, '') || slug.slice(0, 40);
    return slug.replace(/^-+|-+$/g, '');
  }

  // Resolve a /products/<slug> link back to a catalog filter value.
  // Returns '' when the slug is unknown (caller falls back to all products).
  function resolveSectionSlug(slug) {
    slug = String(slug || '').toLowerCase();
    if (!slug || slug === 'all') return '';
    if (slug === 'offers') return 'offers';
    if (Object.prototype.hasOwnProperty.call(SECTION_KEY_BY_SLUG, slug)) return SECTION_KEY_BY_SLUG[slug];
    return '';
  }

  function sectionUrl(name) {
    var slug = slugifySectionName(name);
    return slug ? (window.location.origin + '/products/' + slug) : (window.location.origin + '/products');
  }

  /* ---------- url helpers ---------- */
  function toAbsolute(url) {
    try { return new URL(url, window.location.origin); }
    catch (_) { return new URL(window.location.origin + '/'); }
  }
  // The canonical link that gets copied: no tracking parameters at all.
  function cleanUrl(url) {
    var u = toAbsolute(url);
    ['src', 'source', 'share_source', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid']
      .forEach(function (k) { u.searchParams.delete(k); });
    return u.toString();
  }
  function withSrc(url, source) {
    var u = toAbsolute(url);
    u.searchParams.set('src', source);
    return u.toString();
  }

  /* ---------- small utils ---------- */
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(message) {
    var st = window.__techStoreState;
    if (st && typeof st.showToast === 'function') { try { st.showToast(message); return; } catch (_) {} }
    var old = document.querySelector('.ts-toast');
    if (old) old.remove();
    var el = document.createElement('div');
    el.className = 'ts-toast';
    el.textContent = message;
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 2200);
  }
  function copyText(text, done) {
    function legacy() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        var ok = document.execCommand('copy'); ta.remove();
        if (ok) { done(true); return; }
      } catch (_) {}
      window.prompt('انسخ الرابط:', text);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, legacy);
    } else legacy();
  }

  var SHARE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/><line x1="15.4" y1="6.5" x2="8.6" y2="10.5"/></svg>';

  /* ---------- QR ---------- */
  function qrAvailable() { return typeof window.qrcode === 'function'; }
  function drawQr(canvas, text, targetPx) {
    var qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    var n = qr.getModuleCount();
    var margin = 4;
    var scale = Math.max(2, Math.floor(targetPx / (n + margin * 2)));
    var size = (n + margin * 2) * scale;
    canvas.width = size; canvas.height = size;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#0f172a';
    for (var y = 0; y < n; y++) {
      for (var x = 0; x < n; x++) {
        if (qr.isDark(y, x)) ctx.fillRect((x + margin) * scale, (y + margin) * scale, scale, scale);
      }
    }
    return size;
  }
  function qrPngDataUrl(text) {
    try {
      var c = document.createElement('canvas');
      drawQr(c, text, 640);
      return c.toDataURL('image/png');
    } catch (_) { return ''; }
  }

  /* ---------- the sheet ---------- */
  var currentSheet = null;
  function close() {
    if (currentSheet) { currentSheet.remove(); currentSheet = null; }
    document.removeEventListener('keydown', onKey);
  }
  function onKey(e) { if (e.key === 'Escape') close(); }

  function openNow(opts) {
    opts = opts || {};
    close();
    var url = cleanUrl(opts.url || window.location.href);
    var qrUrl = withSrc(url, 'qr');
    var title = String(opts.title || document.title || 'TECHNOLOGY').trim();
    var subtitle = String(opts.subtitle || 'رابط قصير جاهز للمشاركة');

    var wrap = document.createElement('div');
    wrap.className = 'ts-overlay';
    wrap.innerHTML =
      '<div class="ts-backdrop"></div>' +
      '<section class="ts-sheet" role="dialog" aria-modal="true" aria-label="مشاركة الرابط">' +
        '<header><div><small>' + esc(subtitle) + '</small><h3>' + esc(title) + '</h3></div>' +
        '<button type="button" class="ts-close" aria-label="إغلاق">×</button></header>' +
        '<div class="ts-linkrow">' +
          '<input type="text" readonly value="' + esc(url) + '" aria-label="الرابط" onclick="this.select()">' +
          '<button type="button" class="ts-copybtn">نسخ</button>' +
        '</div>' +
        (qrAvailable()
          ? '<div class="ts-qrbox"><canvas class="ts-qr" aria-label="QR code"></canvas>' +
            '<p class="ts-qr-caption">امسح الكود بكاميرا الموبايل لفتح الرابط مباشرة</p>' +
            '<a class="ts-qr-dl" download="qr-code.png" href="#">⬇ تحميل صورة QR</a></div>'
          : '') +
        '<div class="ts-grid">' +
          '<a class="wa" target="_blank" rel="noopener" href="' + esc('https://wa.me/?text=' + encodeURIComponent(withSrc(url, 'whatsapp'))) + '"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i><span>واتساب</span></a>' +
          '<a class="fb" target="_blank" rel="noopener" href="' + esc('https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(withSrc(url, 'facebook'))) + '"><i class="fa-brands fa-facebook-f" aria-hidden="true"></i><span>فيسبوك</span></a>' +
          '<a class="tg" target="_blank" rel="noopener" href="' + esc('https://t.me/share/url?url=' + encodeURIComponent(withSrc(url, 'telegram'))) + '"><i class="fa-brands fa-telegram" aria-hidden="true"></i><span>تليجرام</span></a>' +
          '<button type="button" class="ts-copy2"><i class="fa-solid fa-link" aria-hidden="true"></i><span>نسخ الرابط</span></button>' +
        '</div>' +
        '<button type="button" class="ts-system">' + SHARE_ICON + '<span>مشاركة من الهاتف</span></button>' +
      '</section>';

    document.body.appendChild(wrap);
    currentSheet = wrap;
    document.addEventListener('keydown', onKey);

    wrap.querySelector('.ts-backdrop').addEventListener('click', close);
    wrap.querySelector('.ts-close').addEventListener('click', close);

    var input = wrap.querySelector('.ts-linkrow input');
    var copyBtn = wrap.querySelector('.ts-copybtn');
    function doCopy() {
      copyText(url, function (ok) {
        if (!ok) return;
        toast('تم نسخ الرابط');
        if (copyBtn) {
          copyBtn.textContent = 'تم ✓';
          copyBtn.classList.add('is-copied');
          setTimeout(function () { copyBtn.textContent = 'نسخ'; copyBtn.classList.remove('is-copied'); }, 1800);
        }
      });
    }
    if (copyBtn) copyBtn.addEventListener('click', doCopy);
    var copy2 = wrap.querySelector('.ts-copy2');
    if (copy2) copy2.addEventListener('click', doCopy);

    if (qrAvailable()) {
      try {
        drawQr(wrap.querySelector('.ts-qr'), qrUrl, 232);
        var png = qrPngDataUrl(qrUrl);
        var dl = wrap.querySelector('.ts-qr-dl');
        if (png && dl) {
          dl.href = png;
          var name = slugifySectionName(title) || 'link';
          dl.setAttribute('download', 'qr-' + name + '.png');
        } else if (dl) { dl.style.display = 'none'; }
      } catch (_) {
        var box = wrap.querySelector('.ts-qrbox');
        if (box) box.style.display = 'none';
      }
    }

    wrap.querySelector('.ts-system').addEventListener('click', function () {
      if (navigator.share) {
        navigator.share({ url: url }).catch(function () {});
      } else {
        doCopy();
      }
    });

    if (input) { input.focus(); input.select(); }
    return wrap;
  }

  function shareCurrentPage() {
    open({ url: window.location.href, title: document.title, subtitle: 'رابط الصفحة' });
  }

  /* ---------- declarative buttons: [data-share] ---------- */
  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-share]') : null;
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    // v2.9.13: لو منتج مفتوح في صفحة المنتجات، زرار المشاركة في الهيدر يشارك المنتج
    // بنفس رابطه /products/<اسم المنتج> بدل رابط الكتالوج العام.
    var active = window.__techActiveProduct;
    open({
      url: (active && active.url) ? active.url : (btn.getAttribute('data-share-url') || window.location.href),
      title: (active && active.title) ? active.title : (btn.getAttribute('data-share-title') || document.title),
      subtitle: (active && active.title) ? 'مشاركة المنتج' : (btn.getAttribute('data-share-subtitle') || 'رابط قصير جاهز للمشاركة')
    });
  }, true);

  /* v2.9.11: load share.css and the QR encoder on demand, so the dialog is always styled
     (even on pages whose HTML forgot the link) and pages do not download the QR library up front. */
  var assetsPromise = null;
  function loadAssets() {
    if (assetsPromise) return assetsPromise;
    var tasks = [];
    var hasCss = false;
    Array.prototype.forEach.call(document.querySelectorAll('link[rel="stylesheet"]'), function (l) { if (/share\.css/.test(l.getAttribute('href') || '')) hasCss = true; });
    if (!hasCss) tasks.push(new Promise(function (res) {
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/share.css?v=2911';
      l.onload = res; l.onerror = res; document.head.appendChild(l); setTimeout(res, 2500);
    }));
    if (!qrAvailable()) tasks.push(new Promise(function (res) {
      var s = document.createElement('script'); s.src = '/vendor/qrcode/qrcode.min.js'; s.async = true;
      s.onload = res; s.onerror = res; document.head.appendChild(s); setTimeout(res, 2500);
    }));
    assetsPromise = Promise.all(tasks).then(function () { return true; });
    return assetsPromise;
  }
  function open(opts) { return loadAssets().then(function () { openNow(opts); }); }
  setTimeout(function () { var i = window.requestIdleCallback || function (f) { return setTimeout(f, 1500); }; i(function () { loadAssets(); }); }, 0);

  window.TechShare = {
    open: open,
    close: close,
    shareCurrentPage: shareCurrentPage,
    slugifySectionName: slugifySectionName,
    resolveSectionSlug: resolveSectionSlug,
    sectionUrl: sectionUrl,
    cleanUrl: cleanUrl,
    SHARE_ICON: SHARE_ICON
  };
})();
