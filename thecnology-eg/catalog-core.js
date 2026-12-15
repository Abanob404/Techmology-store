/* Technology Store v2.9.23 — first-paint catalogue renderer.
 *
 * Why this file exists: on /products the first row of cards could only paint after app.min.js (171 KB)
 * had been parsed and executed, which put the LCP at 4-5 s even though the JSON was already in memory
 * (window.__techProductsPrefetch). This script is deferred and loads BEFORE app.min.js, so the first
 * page of cards paints without waiting for the rest of the store.
 *
 * The card template and every helper below are copied verbatim from app.js. app.js keeps the real
 * render and re-renders the same markup afterwards; this file never invents markup of its own.
 * It does not touch the data source, the ranking or the filters: same JSON, same TechMerch order.
 */
(function () {
    'use strict';

const LOCAL_FALLBACK_IMAGE = './assets/no-image.svg';

const DEFAULT_SOCIAL_SETTINGS = {
    whatsappNumber: '201515664919',
    whatsappChannelUrl: 'https://whatsapp.com/channel/0029VbCqfLn9cDDaxSaaXg3W',
    facebookUrl: 'https://www.facebook.com/technologystore.official/',
    instagramUrl: 'https://www.instagram.com/technologystore.official/',
    telegramUrl: 'https://t.me/TehnologyStore',
    tiktokUrl: 'https://www.tiktok.com/@technologystore.official',
    xUrl: 'https://x.com/techstoreeg'
};

const WISHLIST_KEY = 'tech_store_wishlist_v1';

const COMPARE_KEY = 'tech_store_compare_v1';

const RECENT_KEY = 'tech_store_recent_v1';

const OFFERS_CATEGORY_KEY = '__store_offers__';

const DEFAULT_OFFERS_LABEL = '🔥 عروض وخصومات';

function sanitizeUrlForAttribute(value) {
    const v = typeof value === 'string' ? value.trim() : '';
    if (!v) return '';
    const scheme = (v.match(/^([a-z][a-z0-9+.-]*):/i) || [])[1];
    if (scheme && !/^https?$/i.test(scheme) && !/^data:image\/(png|jpe?g|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/i.test(v)) return '';
    return v.replace(/["'<>`\\\s]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
}

function socialSettings() { return { ...DEFAULT_SOCIAL_SETTINGS, ...(window.storeSettings || {}) }; }

function escapeStoreHtml(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

function getSafeImageUrl(url, fallback = LOCAL_FALLBACK_IMAGE) {
    const value = sanitizeUrlForAttribute(url);
    return value && !isPlaceholderImage(value) ? value : fallback;
}

function getOptimizedImageUrl(url, width = 400, height = 400) {
    const safeUrl = getSafeImageUrl(url);
    // Add Cloudinary transformations only to actual Cloudinary upload URLs.
    if (/^https:\/\/res\.cloudinary\.com\//i.test(safeUrl) && safeUrl.includes('/image/upload/')) {
        if (/\/image\/upload\/(?:w_|h_|c_|q_|f_)/.test(safeUrl)) return safeUrl;
        const w=Math.max(40,Math.min(1600,Math.round(Number(width)||400)));
        const h=Math.max(40,Math.min(1600,Math.round(Number(height)||400)));
        // v2.9.19: f_auto makes Cloudinary answer Cache-Control: private, which reads as a
        // short cache lifetime to Lighthouse and stops shared caching at the edge. Pin the
        // format instead (same bytes, same webp) so the response stays public + immutable.
        const fmt = /\.(gif|svg)(\?|$)/i.test(safeUrl) ? '' : ',f_webp';
        return safeUrl.replace('/image/upload/', `/image/upload/w_${w},h_${h},c_fit,q_auto:good${fmt}/`);
    }
    return safeUrl;
}

function isPlaceholderImage(url) {
    if (!url || typeof url !== 'string') return true;
    return /placehold\.co|no-image|No\+Image/i.test(url);
}

function getFallbackImage(product) {
    if (window.defaultProductImage && !isPlaceholderImage(window.defaultProductImage)) {
        return window.defaultProductImage;
    }
    return LOCAL_FALLBACK_IMAGE;
}

function buildWhatsappUrl(message = '') {
    const number = String(socialSettings().whatsappNumber || DEFAULT_SOCIAL_SETTINGS.whatsappNumber).replace(/\D/g, '');
    return `https://wa.me/${number}${message ? `?text=${encodeURIComponent(message)}` : ''}`;
}

function readIdList(key) {
    try { const value = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(value) ? value.map(String) : []; }
    catch (_) { return []; }
}

function getWishlistIds() { return readIdList(WISHLIST_KEY); }

function isWishlisted(id) { return getWishlistIds().includes(String(id)); }

function getCompareIds() { return readIdList(COMPARE_KEY).slice(0, 3); }

function isCompared(id) { return getCompareIds().includes(String(id)); }

function featureEnabled(key, fallback = true) { const v = window.storeSettings?.[key]; return v === undefined ? fallback : Boolean(v); }

function getPopularityScore(id) {
    const a = window.globalAnalytics || {};
    const views = a.views?.[id]?.count || 0;
    const cartAdds = a.cart_adds?.[id]?.count || 0;
    const whatsapp = a.whatsapp_orders?.[id]?.count || 0;
    return (whatsapp * 10) + (cartAdds * 5) + views;
}

function isNewProduct(product) {
    const days = Math.max(1, Number(window.storeSettings?.newProductDays || 30));
    const created = product?.createdAt ? new Date(product.createdAt).getTime() : 0;
    return created > 0 && (Date.now() - created) <= days * 86400000;
}

function isActiveCatalogOffer(product, now = Date.now()) {
    return window.TechMerch?.isActiveOffer(product, now) ?? false;
}

function applySiteOffers(list) {
    const now = Date.now();
    return (Array.isArray(list) ? list : []).map(product => {
        if (!product || typeof product !== 'object') return product;
        const offer = Number(product.offerPrice);
        const price = Number(product.price);
        if (!(offer > 0) || !(price > 0) || !(offer < price)) return product;
        const ends = product.discountExpiresAt ? new Date(product.discountExpiresAt).getTime() : 0;
        if (ends && !(ends > now)) return product;
        return Object.assign({}, product, { oldPrice: price, price: offer });
    });
}

    function buildCard(p, index) {
        const specsHtml = Array.isArray(p.description) 
            ? p.description.slice(0, 2).map(spec => `<li class="flex gap-2 items-start"><span class="text-primary mt-1">•</span><span>${escapeStoreHtml(spec)}</span></li>`).join('') 
            : `<li class="flex gap-2 items-start"><span class="text-primary mt-1">•</span><span>${escapeStoreHtml(p.description || '')}</span></li>`;
        const priceDisplay = isNaN(p.price) ? p.price : `${p.price} ج.م`;
        const hasDiscount = isActiveCatalogOffer(p);
        const discountPercentage = hasDiscount ? Math.round(((Number(p.oldPrice) - Number(p.price)) / Number(p.oldPrice)) * 100) : 0;

        const priceHtml = hasDiscount 
            ? `<div class="flex flex-col">
                 <span class="text-[10px] md:text-xs text-on-surface-variant/50 line-through font-mono-data mb-0.5">${p.oldPrice} ج.م</span>
                 <span class="font-display-lg text-base md:text-xl text-primary text-glow font-bold">${p.price} ج.م</span>
               </div>`
            : `<span class="font-display-lg text-base md:text-xl text-primary text-glow font-bold">${priceDisplay}</span>`;
        
        let availabilityBadge = '';
        let isOutOfStock = false;
        if (window.TechMerch.availableQuantity(p) === 0) {
            isOutOfStock = true;
            availabilityBadge = `<div class="catalog-stock-badge catalog-stock-badge--out">نفدت الكمية</div>`;
        } else {
            // لا نعرض عدد القطع المتبقية للعميل؛ أي مخزون موجب يظهر فقط كـ "متوفر".
            availabilityBadge = `<div class="catalog-stock-badge catalog-stock-badge--in">متوفر</div>`;
        }
        const autoBadges = [];
        if (p.customBadge) autoBadges.push({text:p.customBadge, cls:'custom'});
        if (p.isFeatured) autoBadges.push({text:'مميز', cls:'featured'});
        if (isNewProduct(p)) autoBadges.push({text:'جديد', cls:'new'});
        if (getPopularityScore(p._id) >= 10) autoBadges.push({text:'رائج', cls:'popular'});
        const growthBadgesHtml = autoBadges.slice(0,2).map(b => `<span class="catalog-growth-badge catalog-growth-badge--${b.cls}">${escapeStoreHtml(b.text)}</span>`).join('');

        let discountTimerHtml = '';
        if (hasDiscount && p.discountExpiresAt && new Date(p.discountExpiresAt).getTime() > Date.now() && new Date(p.discountExpiresAt).getTime() - Date.now() < 72*3600000) {
            discountTimerHtml = `
                <div class="catalog-card-countdown countdown-container" data-expires="${p.discountExpiresAt}">
                    <div class="countdown-timer" dir="ltr">جاري الحساب...</div>
                </div>
            `;
        }

        const whatsappLink = buildWhatsappUrl(`أريد الاستفسار عن منتج: ${p.title}`);

        const fbImage = getFallbackImage(p);
        const hasValidImage = !!(p.image && !isPlaceholderImage(p.image));
        const optimizedImage = hasValidImage ? getOptimizedImageUrl(p.image, 400, 400) : fbImage;
        const smallImage = hasValidImage ? getOptimizedImageUrl(p.image, 200, 200) : fbImage;
        const priorityCount = window.matchMedia('(max-width: 767px)').matches ? 2 : 4;
        const loadingAttr = index < priorityCount ? 'eager' : 'lazy';
        const priorityAttr = index < priorityCount ? 'fetchpriority="high"' : '';
        const decodeAttr = 'decoding="async"';

        const cardHtml = `
            <article class="catalog-product-card glass-panel rounded-xl overflow-hidden flex flex-col card-hover-effect transition-all duration-300 group ${isOutOfStock ? 'opacity-70' : ''}">
                <div class="catalog-product-media relative aspect-square w-full bg-gradient-to-b from-surface-container-highest to-surface flex items-center justify-center overflow-hidden cursor-pointer" onclick="openProductModal('${p._id}')">
                    <img alt="${escapeStoreHtml(p.title)}" loading="${loadingAttr}" ${priorityAttr} ${decodeAttr} width="400" height="400" class="catalog-product-image max-w-full max-h-full w-auto h-auto object-contain p-2 rounded-2xl group-hover:scale-105 transition-transform duration-500" src="${optimizedImage}" onload="this.closest('.catalog-product-media')?.classList.add('img-ready')" onerror="handleProductImageError(this)" ${hasValidImage ? 'srcset="' + smallImage + ' 200w, ' + optimizedImage + ' 400w" sizes="(max-width: 768px) 200px, 400px"' : ''}>
                </div>
                <div class="catalog-product-body p-3 md:p-5 flex flex-col flex-1">
                    <div class="catalog-card-flagrow">
                        <div class="catalog-growth-badges">${hasDiscount ? `<span class="catalog-growth-badge catalog-growth-badge--sale">خصم ${discountPercentage}%</span>` : ''}${growthBadgesHtml}</div>
                        ${availabilityBadge}
                    </div>
                    <div class="catalog-card-meta">
                        <span class="catalog-card-category">${escapeStoreHtml(p.category)}</span>
                        ${p.publicBrand ? `<span class="catalog-card-brand">${escapeStoreHtml(p.publicBrand)}</span>` : ''}
                    </div>
                    <h2 class="catalog-product-title font-headline-md text-sm md:text-lg text-on-surface leading-tight mb-2 line-clamp-2 cursor-pointer hover:text-primary transition-colors" onclick="openProductModal('${p._id}')">${escapeStoreHtml(p.title)}</h2>
                    ${p.warranty ? `<div class="catalog-card-warranty"><span class="material-symbols-outlined">verified_user</span>${escapeStoreHtml(p.warranty)}</div>` : ''}
                    <ul class="hidden md:flex text-xs text-on-surface-variant mb-4 flex-col gap-1.5 flex-1">${specsHtml}</ul>
                    
                    <div class="catalog-product-footer mt-auto pt-3 md:pt-4 flex flex-col gap-2 border-t border-outline-variant/30">
                        <div class="catalog-card-pricerow">
                            <div class="catalog-card-pricegroup">
                            ${priceHtml}

                            ${discountTimerHtml}
                            </div>
                            <div class="catalog-card-tools">
                                <div class="catalog-card-quick-tools">
                        ${featureEnabled('enableWishlist') ? `<button type="button" class="catalog-quick-icon" data-wishlist-id="${p._id}" onclick="toggleWishlist('${p._id}', event)" aria-label="إضافة للمفضلة" aria-pressed="${isWishlisted(p._id)}"><span class="material-symbols-outlined">${isWishlisted(p._id)?'favorite':'favorite_border'}</span></button>` : ''}
                        ${featureEnabled('enableCompare') ? `<button type="button" class="catalog-quick-icon" data-compare-id="${p._id}" onclick="toggleCompare('${p._id}', event)" aria-label="مقارنة المنتج" aria-pressed="${isCompared(p._id)}"><span class="material-symbols-outlined">compare_arrows</span></button>` : ''}
                    </div>
                            <button onclick="event.stopPropagation(); shareProductById('${p._id}')" class="text-on-surface-variant hover:text-primary transition-colors p-2 bg-surface rounded-full border border-outline-variant/30 shrink-0" title="مشاركة">
                                <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5 text-gray-400" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"/>
                                </svg>
                            </button>
                            </div>
                        </div>
                        <div class="catalog-product-actions grid grid-cols-2 gap-1.5 sm:gap-2">
                            <button onclick="addToCart('${p._id}'); event.stopPropagation();" class="${!isOutOfStock ? 'bg-primary/20 hover:bg-primary/30 border border-primary/30 text-primary' : 'bg-primary/10 border border-primary/10 text-primary/40 pointer-events-none'} w-full rounded h-10 px-1 sm:px-2 text-[10px] sm:text-[11px] md:text-xs font-bold transition-all flex items-center justify-center gap-1 sm:gap-2" title="أضف للسلة">
                                <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 sm:w-5 sm:h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z"></path></svg>
                                <span class="whitespace-nowrap">أضف للسلة</span>
                            </button>
                            <a href="${whatsappLink}" target="_blank" onclick="event.stopPropagation();" class="${!isOutOfStock ? 'bg-green-500 hover:bg-green-600 text-white' : 'bg-[#00D06C]/50 text-white/50 pointer-events-none'} w-full rounded h-10 px-1 sm:px-2 text-[10px] sm:text-[11px] md:text-xs font-bold transition-all flex items-center justify-center gap-1 sm:gap-2" title="استفسر">
                                <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 sm:w-5 sm:h-5 shrink-0" fill="currentColor" viewBox="0 0 16 16"><path d="M13.601 2.326A7.85 7.85 0 0 0 7.994 0C3.627 0 .068 3.558.064 7.926c0 1.399.366 2.76 1.057 3.965L0 16l4.204-1.102a7.9 7.9 0 0 0 3.79.965h.004c4.368 0 7.926-3.558 7.93-7.93A7.9 7.9 0 0 0 13.6 2.326zM7.994 14.521a6.6 6.6 0 0 1-3.356-.92l-.24-.144-2.494.654.666-2.433-.156-.251a6.56 6.56 0 0 1-1.007-3.505c0-3.626 2.957-6.584 6.591-6.584a6.56 6.56 0 0 1 4.66 1.931 6.56 6.56 0 0 1 1.928 4.66c-.004 3.639-2.961 6.592-6.592 6.592m3.615-4.934c-.197-.099-1.17-.578-1.353-.646-.182-.065-.315-.099-.445.099-.133.197-.513.646-.627.775-.114.133-.232.148-.43.05-.197-.1-.836-.308-1.592-.985-.59-.525-.985-1.175-1.103-1.372-.114-.198-.011-.304.088-.403.087-.088.197-.232.296-.346.1-.114.133-.198.198-.33.065-.134.034-.248-.015-.347-.05-.099-.445-1.076-.612-1.47-.16-.389-.323-.335-.445-.34-.114-.007-.247-.007-.38-.007a.73.73 0 0 0-.529.247c-.182.198-.691.677-.691 1.654s.71 1.916.81 2.049c.098.133 1.394 2.132 3.383 2.992.47.205.84.326 1.129.418.475.152.904.129 1.246.08.38-.058 1.171-.48 1.338-.943.164-.464.164-.86.114-.943-.049-.084-.182-.133-.38-.232"/></svg>
                                <span class="whitespace-nowrap">استفسر</span>
                            </a>
                        </div>
                    </div>
                </div>
            </article>
        `;
        return cardHtml;
    }

    window.TechCatalog = { buildCard: buildCard };

    function firstPaint() {
        var grid = document.getElementById('productsGrid');
        if (!grid) return;
        if (!grid.querySelector('.catalog-skeleton-card')) return;          // a real render already happened
        if (grid.querySelector('.catalog-product-card:not(.catalog-skeleton-card)')) return;
        var promise = window.__techProductsPrefetch;
        if (!promise || !window.TechMerch) return;
        promise.then(function (list) {
            try {
                if (!Array.isArray(list) || !list.length) return;
                if (!grid.querySelector('.catalog-skeleton-card')) return;
                var products = applySiteOffers(list).filter(function (p) {
                    return p && !p.isHidden && p.image && !isPlaceholderImage(p.image);
                });
                products = products.filter(function (p) {
                    return Number(p.price) > 0 && window.TechMerch.availableQuantity(p) > 0;
                });
                var sort = 'featured';
                try { sort = sessionStorage.getItem('tech_currentSort') || 'featured'; } catch (e) {}
                if (sort === 'featured') {
                    products.sort(function (a, b) {
                        return window.TechMerch.compare(a, b, { analytics: window.globalAnalytics, searchTerm: '', offers: false, categorySpecific: false });
                    });
                }
                var page = products.slice(0, 16);
                if (!page.length) return;
                var html = page.map(function (p, i) { return buildCard(p, i); }).join('');
                window.__earlyGridHtml = html;
                grid.innerHTML = html;
                // v2.9.25: publish the same signature app.js computes. app.js then skips rebuilding the
                // same 16 cards, which was a second full render and a long task of its own.
                try {
                    window.__earlyIds = page.map(function (p) { return String(p._id); }).join('|');
                } catch (e) {}
                if (window.applyTechReveal) window.applyTechReveal(grid);
            } catch (e) { if (window.__catalogDebug) console.error('catalog-core failed: ' + (e && e.message)); }
        });
    }

    firstPaint();
})();
