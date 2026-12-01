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
          '<a class="wa" target="_blank" rel="noopener" href="' + esc('https://wa.me/?text=' + encodeURIComponent(withSrc(url, 'whatsapp'))) + '"><svg class="" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true" focusable="false"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg><span>واتساب</span></a>' +
          '<a class="fb" target="_blank" rel="noopener" href="' + esc('https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(withSrc(url, 'facebook'))) + '"><svg class="" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true" focusable="false"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg><span>فيسبوك</span></a>' +
          '<a class="tg" target="_blank" rel="noopener" href="' + esc('https://t.me/share/url?url=' + encodeURIComponent(withSrc(url, 'telegram'))) + '"><svg class="" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true" focusable="false"><path d="M11.944 0A12 12 0 000 12a12 12 0 0012 12 12 12 0 0012-12A12 12 0 0012 0a12 12 0 00-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 01.171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg><span>تليجرام</span></a>' +
          '<button type="button" class="ts-copy2"><svg class="" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true" focusable="false"><path d="M10.59 13.41a1 1 0 001.41 0l3.54-3.54a3 3 0 10-4.24-4.24L9.17 7.76a1 1 0 001.41 1.41l2.12-2.12a1 1 0 111.42 1.41l-3.53 3.54a1 1 0 000 1.41zm2.82-2.82a1 1 0 00-1.41 0l-2.12 2.12a1 1 0 11-1.42-1.41l3.53-3.54a1 1 0 000-1.41 1 1 0 00-1.41 0l-3.54 3.54a3 3 0 104.24 4.24l2.13-2.13a1 1 0 000-1.41z"/></svg><span>نسخ الرابط</span></button>' +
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
