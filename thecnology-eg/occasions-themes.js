/* v2.9.6: occasion themes — shared registry for the storefront (app.js) and the admin (occasions-admin.js).
   Each theme owns: banner gradient/decor (inline SVG, no external assets), slow themed particles,
   and default Egyptian-Arabic copy + a campaign suggestion. No emoji glyphs are drawn as graphics:
   every visual is an inline SVG so nothing renders as a placeholder box. */
(function () {
'use strict';
const S = (inner, vb) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb || '0 0 24 24'}">${inner}</svg>`;
const uri = svg => 'url("data:image/svg+xml;utf8,' + encodeURIComponent(svg) + '")';

/* ---- particle shape library (flat SVG, drawn with the particle's own colors) ---- */
const SHAPES = {
  snowflake: S('<g stroke="#ffffff" stroke-width="1.7" stroke-linecap="round" fill="none"><path d="M12 3v18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M4.2 7.5l15.6 9M4.2 7.5l3.7.2M19.8 16.5l-3.7-.2M19.8 7.5l-15.6 9M19.8 7.5l-3.7.2M4.2 16.5l3.7-.2"/></g>'),
  snowflakeBlue: S('<g stroke="#bae6fd" stroke-width="1.7" stroke-linecap="round" fill="none"><path d="M12 3v18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M4.2 7.5l15.6 9M4.2 7.5l3.7.2M19.8 16.5l-3.7-.2M19.8 7.5l-15.6 9M19.8 7.5l-3.7.2M4.2 16.5l3.7-.2"/></g>'),
  star4: S('<path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z" fill="#fde68a"/>'),
  star4White: S('<path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z" fill="#ffffff"/>'),
  star8: S('<g fill="#fcd34d"><path d="M12 1l1.6 6.2L19 4.5l-3.4 5.4L22 12l-6.4 2.1L19 19.5l-5.4-2.7L12 23l-1.6-6.2L5 19.5l3.4-5.4L2 12l6.4-2.1L5 4.5l5.4 2.7z"/></g>'),
  crescent: S('<path d="M20.5 15.5A9.5 9.5 0 1 1 8.5 3.5a7.6 7.6 0 0 0 12 12z" fill="#fcd34d"/>'),
  lantern: S('<g><rect x="10" y="1.5" width="4" height="2.4" rx="1.1" fill="#b45309"/><path d="M7.5 6.5C7.5 4.5 16.5 4.5 16.5 6.5l1.2 8c0 3-2.7 5-5.7 5s-5.7-2-5.7-5z" fill="#f59e0b"/><path d="M9 6.8v11.4M12 6.4v12.2M15 6.8v11.4" stroke="#b45309" stroke-width="1.1" fill="none"/><rect x="10.4" y="20.6" width="3.2" height="2" rx="1" fill="#b45309"/></g>'),
  heart: S('<path d="M12 21S3.5 15.6 2 10.4C.9 6.6 3.3 3.5 6.6 3.5c2.2 0 4 1.3 5.4 3.4 1.4-2.1 3.2-3.4 5.4-3.4 3.3 0 5.7 3.1 4.6 6.9C20.5 15.6 12 21 12 21z" fill="#f43f5e"/>'),
  heartPink: S('<path d="M12 21S3.5 15.6 2 10.4C.9 6.6 3.3 3.5 6.6 3.5c2.2 0 4 1.3 5.4 3.4 1.4-2.1 3.2-3.4 5.4-3.4 3.3 0 5.7 3.1 4.6 6.9C20.5 15.6 12 21 12 21z" fill="#fb7185"/>'),
  petal: S('<path d="M12 2c4.5 3.5 6.5 8 5 12.5S9.5 21 5 20c-1.5-4.5.5-9 2.5-12.5S10 3.5 12 2z" fill="#fda4af"/>'),
  flower: S('<g><circle cx="12" cy="6" r="3.4" fill="#f472b6"/><circle cx="17.2" cy="10.5" r="3.4" fill="#f472b6"/><circle cx="15" cy="16.5" r="3.4" fill="#f472b6"/><circle cx="9" cy="16.5" r="3.4" fill="#f472b6"/><circle cx="6.8" cy="10.5" r="3.4" fill="#f472b6"/><circle cx="12" cy="11.5" r="3" fill="#fde047"/></g>'),
  flowerPurple: S('<g><circle cx="12" cy="6" r="3.4" fill="#c084fc"/><circle cx="17.2" cy="10.5" r="3.4" fill="#c084fc"/><circle cx="15" cy="16.5" r="3.4" fill="#c084fc"/><circle cx="9" cy="16.5" r="3.4" fill="#c084fc"/><circle cx="6.8" cy="10.5" r="3.4" fill="#c084fc"/><circle cx="12" cy="11.5" r="3" fill="#fef08a"/></g>'),
  gift: S('<g><rect x="3" y="9" width="18" height="12" rx="2" fill="#dc2626"/><rect x="2" y="6" width="20" height="4.5" rx="1.6" fill="#ef4444"/><rect x="10.6" y="6" width="2.8" height="15" fill="#fde68a"/><path d="M12 6c-4 0-5.5-4-2.5-4S12 6 12 6zm0 0c4 0 5.5-4 2.5-4S12 6 12 6z" fill="#fde68a"/></g>'),
  giftGreen: S('<g><rect x="3" y="9" width="18" height="12" rx="2" fill="#15803d"/><rect x="2" y="6" width="20" height="4.5" rx="1.6" fill="#16a34a"/><rect x="10.6" y="6" width="2.8" height="15" fill="#fecaca"/><path d="M12 6c-4 0-5.5-4-2.5-4S12 6 12 6zm0 0c4 0 5.5-4 2.5-4S12 6 12 6z" fill="#fecaca"/></g>'),
  candy: S('<g><path d="M14 3a5 5 0 0 0-5 5v13h3.4V8a1.7 1.7 0 0 1 3.3 0h3.4A5 5 0 0 0 14 3z" fill="#ef4444"/><path d="M9 12h3.4v2.6H9zm0 5h3.4v2.4H9zM12.4 5.6 15.7 3a5 5 0 0 1 2.6 2.2l-3.4 2.6a1.7 1.7 0 0 0-2.5-2.2z" fill="#ffffff"/></g>'),
  confettiR: S('<rect x="7" y="4" width="10" height="15" rx="2" fill="#f43f5e" transform="rotate(18 12 12)"/>'),
  confettiG: S('<rect x="7" y="4" width="10" height="15" rx="2" fill="#fbbf24" transform="rotate(-14 12 12)"/>'),
  confettiV: S('<rect x="7" y="4" width="10" height="15" rx="2" fill="#a78bfa" transform="rotate(24 12 12)"/>'),
  confettiT: S('<rect x="7" y="4" width="10" height="15" rx="2" fill="#2dd4bf" transform="rotate(-22 12 12)"/>'),
  bubble: S('<circle cx="12" cy="12" r="8" fill="none" stroke="#e9d5ff" stroke-width="2.2"/><circle cx="9" cy="9" r="2" fill="#e9d5ff"/>'),
  tag: S('<g><path d="M3 3h8.6L21 12.4a2.4 2.4 0 0 1 0 3.4l-5.2 5.2a2.4 2.4 0 0 1-3.4 0L3 11.6z" fill="#f97316"/><circle cx="8" cy="8" r="2" fill="#fff7ed"/></g>'),
  percent: S('<g stroke="#fde047" stroke-width="2.6" stroke-linecap="round" fill="none"><path d="M19 5 5 19"/><circle cx="7.5" cy="7.5" r="2.6"/><circle cx="16.5" cy="16.5" r="2.6"/></g>'),
  bagShop: S('<g><path d="M5 8h14l-1.2 12.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8z" fill="#fb923c"/><path d="M8.5 10V6.5a3.5 3.5 0 0 1 7 0V10" stroke="#fff7ed" stroke-width="1.8" fill="none" stroke-linecap="round"/></g>'),
  pencil: S('<g><path d="M4 20l1.2-4.2L16.4 4.6a2 2 0 0 1 2.9 0l.1.1a2 2 0 0 1 0 2.9L8.2 18.8z" fill="#fbbf24"/><path d="M4 20l1.2-4.2 3 3z" fill="#f8fafc"/><path d="M16.4 4.6a2 2 0 0 1 2.9 0l.1.1a2 2 0 0 1 0 2.9l-1.2 1.1-2.9-2.9z" fill="#ef4444"/></g>'),
  plane: S('<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" fill="none" stroke="#93c5fd" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>'),
  book: S('<g><path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17.5H6.5A2.5 2.5 0 0 0 4 22z" fill="#3b82f6"/><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" stroke="#bfdbfe" stroke-width="1.6" fill="none"/></g>'),
  leaf1: S('<path d="M20 4C10 4 4 10 4 20c10 0 16-6 16-16z" fill="#d97706"/><path d="M20 4C15 9 9 15 5 19" stroke="#92400e" stroke-width="1.4" fill="none"/>'),
  leaf2: S('<path d="M12 2c5 4 7 9 5 14s-7 7-10 6c-2-4 0-9 2-13s3-5 3-7z" fill="#ea580c"/>'),
  wool: S('<g fill="#f8fafc"><circle cx="8" cy="9" r="4"/><circle cx="13" cy="7" r="4.4"/><circle cx="17" cy="10" r="3.8"/><circle cx="9" cy="13" r="4"/><circle cx="14" cy="13" r="4.2"/><circle cx="12" cy="10" r="4.6"/></g><circle cx="12" cy="15.5" r="3.4" fill="#1f2937"/><circle cx="10.8" cy="15" r=".55" fill="#fff"/><circle cx="13.2" cy="15" r=".55" fill="#fff"/>'),
  spark: S('<g stroke="#fef3c7" stroke-width="1.8" stroke-linecap="round"><path d="M12 4v5M12 15v5M4 12h5M15 12h5M6.3 6.3l3.5 3.5M14.2 14.2l3.5 3.5M17.7 6.3l-3.5 3.5M9.8 14.2l-3.5 3.5"/></g>'),
  tree: S('<g><path d="M12 2 18 10h-3.4L20 16h-4l4.5 6H3.5L8 16H4l5.4-6H6z" fill="#16a34a"/><rect x="10.6" y="20" width="2.8" height="3" rx="1" fill="#92400e"/><path d="M12 2l.8 1.6 1.8.3-1.3 1.3.3 1.8-1.6-.9-1.6.9.3-1.8-1.3-1.3 1.8-.3z" fill="#fde047"/></g>'),
  hat: S('<g><path d="M4 15C5 9 9 5 14 5c3.4 0 5.6 2 6.6 5l-2.4-1c-1-2.2-2.6-3.4-4.6-3.4C9.6 5.6 7 9 6.4 15z" fill="#dc2626"/><rect x="3" y="14" width="16" height="4.4" rx="2.2" fill="#f8fafc"/><circle cx="20.5" cy="9.5" r="2.6" fill="#f8fafc"/></g>'),
  mitten: S('<g><path d="M8 3a5 5 0 0 1 5 5v1.5l2.4-1.2a2.6 2.6 0 0 1 3.3 3.8L13 17v4H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5z" fill="#38bdf8"/><rect x="4.5" y="19" width="9" height="3" rx="1.5" fill="#e0f2fe"/></g>')
};

/* ---- banner decorations (one flat SVG scene per theme, ~150x64) ---- */
const DECOR = {
  christmas: S(
    '<g>' +
    '<path d="M26 6 39 24h-6.5L43 36H9l10.5-12H13z" fill="#15803d"/>' +
    '<rect x="23" y="36" width="6.5" height="6" rx="1.4" fill="#7c4a21"/>' +
    '<path d="M26 1.5l1.6 3.2 3.5.5-2.5 2.5.6 3.5-3.2-1.7-3.2 1.7.6-3.5-2.5-2.5 3.5-.5z" fill="#fde047"/>' +
    '<circle cx="21" cy="22" r="1.7" fill="#ef4444"/><circle cx="30" cy="27" r="1.7" fill="#fbbf24"/><circle cx="25" cy="32" r="1.7" fill="#93c5fd"/>' +
    '<rect x="46" y="32" width="13" height="10" rx="1.8" fill="#dc2626"/><path d="M52.5 32v10M46 37h13" stroke="#fde68a" stroke-width="1.8"/><path d="M52.5 32c-3.2 0-4.4-3.2-2-3.2s2 3.2 2 3.2 0-3.2 2-3.2 1.2 3.2-2 3.2z" fill="#fde68a"/>' +
    '<rect x="61" y="35" width="10" height="7" rx="1.5" fill="#2563eb"/><path d="M66 35v7M61 38.5h10" stroke="#dbeafe" stroke-width="1.5"/>' +
    '<g transform="translate(-13,0)"><circle cx="96" cy="24" r="9.5" fill="#ffd9b3"/>' +
    '<path d="M86.5 24c0 8.5 3.8 13.5 9.5 13.5s9.5-5 9.5-13.5c-1.8 3.6-3.6 4.8-4.7 4.8-1 0-1.8-1.9-4.8-1.9s-3.8 1.9-4.8 1.9c-1.1 0-2.9-1.2-4.7-4.8z" fill="#f8fafc"/>' +
    '<path d="M85.5 21c1-7.5 5.6-11.5 10.5-11.5 3.8 0 6.7 1.9 8.6 4.8l2.9-1.9 1 3.8-3.8 1c-1.9-2.9-4.8-4.8-8.6-4.8-3.8 0-7.6 3-8.6 8.6z" fill="#dc2626"/>' +
    '<circle cx="108.5" cy="13.5" r="2.9" fill="#fff"/>' +
    '<circle cx="92.5" cy="22" r="1.05" fill="#1f2937"/><circle cx="99.5" cy="22" r="1.05" fill="#1f2937"/><circle cx="96" cy="25.5" r="1.5" fill="#f87171"/></g>' +
    '<g transform="translate(99,3) scale(.72)">' +
    '<path d="M2 26h20c3 0 5 2 5 5v2.4H7c-3 0-5-2-5-5z" fill="#7c2d12"/>' +
    '<rect x="8" y="19.4" width="9" height="7.2" rx="1.4" fill="#dc2626"/><path d="M12.5 19.4v7.2M8 23h9" stroke="#fde68a" stroke-width="1.3"/>' +
    '<path d="M0 37h31c2.2 0 3.4-1.4 3.4-3" stroke="#451a03" stroke-width="2.4" fill="none" stroke-linecap="round"/>' +
    '<path d="M4 34.5v-3.5M25 34.5v-3.5" stroke="#451a03" stroke-width="2"/>' +
    '<g fill="#451a03"><ellipse cx="45" cy="22" rx="7" ry="4.6"/><path d="M50 20.5 54.4 13l3 1.2-3.2 7.6z"/><circle cx="56.5" cy="12.5" r="3.1"/><path d="M59 12.2l3 1" stroke="#451a03" stroke-width="1.6" stroke-linecap="round"/>' +
    '<path d="M55 10 52.8 6M55 10l1.2-4M55 10l3.2-2" stroke="#451a03" stroke-width="1.3" fill="none" stroke-linecap="round"/>' +
    '<path d="M40 25.5V34M44.5 26v8.5M49 25.5V34M53 23.5v8" stroke="#451a03" stroke-width="1.7" stroke-linecap="round"/></g></g>' +
    '<path d="M104 47c10 2.6 22 2.6 32 0" stroke="#e2e8f0" stroke-width="2" stroke-linecap="round" fill="none" opacity=".7"/></g>', '0 0 150 50'),
  newyear: S(
    '<g><g stroke="#fcd34d" stroke-width="1.7" stroke-linecap="round"><path d="M30 30V10M30 30 18 16M30 30l12-14M30 30 16 26M30 30l14-4M30 30l-9 9M30 30l9 9"/></g><circle cx="30" cy="30" r="3" fill="#fde047"/>' +
    '<g stroke="#a78bfa" stroke-width="1.5" stroke-linecap="round"><path d="M64 36V22M64 36 55 26M64 36l9-10M64 36l-12-3M64 36l12-3"/></g><circle cx="64" cy="36" r="2.2" fill="#c4b5fd"/>' +
    '<g stroke="#f472b6" stroke-width="1.5" stroke-linecap="round"><path d="M100 34V20M100 34l-9-10M100 34l9-10M100 34l-12-3M100 34l12-3M100 34l-7 7M100 34l7 7"/></g><circle cx="100" cy="34" r="2.2" fill="#f9a8d4"/>' +
    '<path d="M12 44c4-2 8-2 12 0M74 46c4-2 8-2 12 0M118 42c5-2.4 10-2.4 15 0" stroke="#e9d5ff" stroke-width="1.6" fill="none" stroke-linecap="round" opacity=".8"/>' +
    '<circle cx="126" cy="12" r="1.6" fill="#fcd34d"/><circle cx="45" cy="8" r="1.4" fill="#f9a8d4"/><circle cx="84" cy="10" r="1.3" fill="#93c5fd"/></g>', '0 0 150 50'),
  ramadan: S(
    '<g><path d="M52 4a17 17 0 1 0 12 29A13.6 13.6 0 0 1 52 4z" fill="#fcd34d"/>' +
    '<path d="M76 8l1.3 4.4L82 13.7l-4.7 1.3L76 19.5l-1.3-4.5-4.7-1.3 4.7-1.3z" fill="#fde68a"/>' +
    '<path d="M94 22l1 3.4 3.6 1-3.6 1-1 3.5-1-3.5-3.6-1 3.6-1z" fill="#fde68a"/>' +
    '<g><rect x="110" y="4" width="7" height="4" rx="1.8" fill="#b45309"/><path d="M104.5 12c0-3.6 18-3.6 18 0l2 13.4c0 5-4.7 8.6-9.9 8.6s-10-3.6-10-8.6z" fill="#f59e0b"/><path d="M109 12.4v20.2M113.5 11.6V33.6M118 12.4v20.2" stroke="#b45309" stroke-width="1.6" fill="none"/><rect x="111.6" y="34.6" width="5.8" height="3.4" rx="1.6" fill="#b45309"/></g>' +
    '<path d="M8 46c7-3 14-3 21 0M66 48c6-2.4 12-2.4 18 0" stroke="#99f6e4" stroke-width="1.7" fill="none" stroke-linecap="round" opacity=".8"/>' +
    '<circle cx="14" cy="14" r="1.5" fill="#fde68a"/><circle cx="34" cy="8" r="1.2" fill="#a5f3fc"/><circle cx="132" cy="44" r="1.4" fill="#fde68a"/></g>', '0 0 150 50'),
  eidfitr: S(
    '<g><path d="M30 6a14 14 0 1 0 10 24A11.3 11.3 0 0 1 30 6z" fill="#fcd34d"/>' +
    '<path d="M52 8l1.2 4 4.2 1.2-4.2 1.2L52 18.5l-1.2-4.1-4.2-1.2 4.2-1.2z" fill="#fff"/>' +
    '<rect x="66" y="26" width="16" height="12" rx="2" fill="#0d9488"/><rect x="65" y="23" width="18" height="4.4" rx="1.6" fill="#14b8a6"/><rect x="73" y="23" width="2.6" height="15" fill="#fef3c7"/><path d="M74.5 23c-3.4 0-4.6-3.4-2.1-3.4s2.1 3.4 2.1 3.4 0-3.4 2.1-3.4 1.3 3.4-2.1 3.4z" fill="#fef3c7"/>' +
    '<g stroke="#fcd34d" stroke-width="1.6" stroke-linecap="round"><path d="M104 20V8M104 20l-8-8M104 20l8-8M104 20l-10-2M104 20l10-2"/></g><circle cx="104" cy="20" r="2.4" fill="#fde047"/>' +
    '<g stroke="#5eead4" stroke-width="1.4" stroke-linecap="round"><path d="M126 32V22M126 32l-7-7M126 32l7-7M126 32l-9-2M126 32l9-2"/></g><circle cx="126" cy="32" r="2" fill="#99f6e4"/>' +
    '<path d="M12 44c4-2 8-2 12 0M90 46c5-2.2 10-2.2 15 0" stroke="#fef3c7" stroke-width="1.6" fill="none" stroke-linecap="round" opacity=".85"/></g>', '0 0 150 50'),
  eidadha: S(
    '<g><g fill="#f8fafc"><circle cx="34" cy="22" r="8"/><circle cx="44" cy="19" r="8.6"/><circle cx="52" cy="24" r="7.6"/><circle cx="36" cy="30" r="7.6"/><circle cx="46" cy="30" r="8"/><circle cx="42" cy="24" r="9"/></g>' +
    '<circle cx="42" cy="35" r="6.4" fill="#1f2937"/><circle cx="39.8" cy="33.8" r=".95" fill="#fff"/><circle cx="44.2" cy="33.8" r=".95" fill="#fff"/><ellipse cx="42" cy="37.6" rx="1.5" ry="1.1" fill="#f9a8d4"/>' +
    '<path d="M34 12c-2.5-3.4-1.5-6.5.8-7.2M50 12c2.5-3.4 1.5-6.5-.8-7.2" stroke="#fcd34d" stroke-width="1.7" fill="none" stroke-linecap="round"/>' +
    '<path d="M84 8a13 13 0 1 0 9.1 22.2A10.5 10.5 0 0 1 84 8z" fill="#fcd34d"/>' +
    '<path d="M104 10l1.1 3.7 3.9 1.1-3.9 1.1-1.1 3.9-1.1-3.9-3.9-1.1 3.9-1.1z" fill="#fff"/>' +
    '<path d="M116 30c5-2.2 10-2.2 15 0M8 42c5-2.2 10-2.2 15 0" stroke="#d9f99d" stroke-width="1.7" fill="none" stroke-linecap="round" opacity=".85"/>' +
    '<circle cx="122" cy="10" r="1.5" fill="#fde68a"/></g>', '0 0 150 50'),
  whitefriday: S(
    '<g><path d="M18 14h17.2l8 8a3 3 0 0 1 0 4.2L33.4 36a3 3 0 0 1-4.2 0l-11.2-9.8z" fill="#f97316"/><circle cx="24" cy="20" r="2.4" fill="#fff7ed"/>' +
    '<g stroke="#fde047" stroke-width="3" stroke-linecap="round" fill="none"><path d="M66 12 52 34"/><circle cx="55" cy="14.5" r="3.4"/><circle cx="63" cy="31" r="3.4"/></g>' +
    '<g><path d="M84 16h22l-1.8 19.4a3 3 0 0 1-3 2.8H88.8a3 3 0 0 1-3-2.8z" fill="#fb923c"/><path d="M89.5 19v-5.5a5.5 5.5 0 0 1 11 0V19" stroke="#fff7ed" stroke-width="2.4" fill="none" stroke-linecap="round"/></g>' +
    '<g fill="#e4e4e7"><rect x="118" y="10" width="6" height="15" rx="1.6" transform="rotate(18 121 17)"/><rect x="130" y="22" width="6" height="15" rx="1.6" transform="rotate(-16 133 29)"/><rect x="120" y="34" width="6" height="12" rx="1.6" transform="rotate(40 123 40)"/></g>' +
    '<path d="M8 42c5-2.2 10-2.2 15 0M48 46c5-2.2 10-2.2 15 0" stroke="#fdba74" stroke-width="1.6" fill="none" stroke-linecap="round" opacity=".8"/></g>', '0 0 150 50'),
  valentine: S(
    '<g><path d="M30 44S12 33.5 9 24.4C6.8 17.7 11 12.5 16.9 12.5c4 0 7.3 2.3 9.6 6 2.3-3.7 5.6-6 9.6-6 5.9 0 10.1 5.2 7.9 11.9C41 33.5 30 44 30 44z" fill="#fb7185"/>' +
    '<path d="M26 22c-2-3.4-6-4.4-8.6-2.6" stroke="#fff1f2" stroke-width="1.8" fill="none" stroke-linecap="round"/>' +
    '<g><circle cx="74" cy="22" r="7.5" fill="#e11d48"/><path d="M74 14.5c3 0 5.5 2.4 5.5 5.5S77 25.5 74 25.5 68.5 23 68.5 20" fill="none" stroke="#fda4af" stroke-width="1.7"/><path d="M74 29.5V44" stroke="#15803d" stroke-width="2.2" stroke-linecap="round"/><path d="M74 36c-4.5 0-6.5-2.4-6.5-5 4 0 6.5 2 6.5 5zm0 2c4.5 0 6.5-2.4 6.5-5-4 0-6.5 2-6.5 5z" fill="#16a34a"/></g>' +
    '<path d="M102 40s-9-6-11-11.5c-1.2-3.9 1.2-7 4.6-7 2.3 0 4.2 1.3 5.5 3.4 1.3-2.1 3.2-3.4 5.5-3.4 3.4 0 5.8 3.1 4.6 7C109 34 102 40 102 40z" fill="#f43f5e"/>' +
    '<path d="M124 14l1.2 4 4.2 1.2-4.2 1.2-1.2 4.1-1.2-4.1-4.2-1.2 4.2-1.2z" fill="#fecdd3"/>' +
    '<circle cx="54" cy="10" r="1.5" fill="#fda4af"/><circle cx="92" cy="8" r="1.3" fill="#fecdd3"/></g>', '0 0 150 50'),
  mothers: S(
    '<g><g><circle cx="30" cy="18" r="5.5" fill="#f472b6"/><circle cx="38.6" cy="26.8" r="5.5" fill="#f472b6"/><circle cx="35" cy="36.4" r="5.5" fill="#f472b6"/><circle cx="25" cy="36.4" r="5.5" fill="#f472b6"/><circle cx="21.4" cy="26.8" r="5.5" fill="#f472b6"/><circle cx="30" cy="28" r="4.6" fill="#fde047"/></g>' +
    '<path d="M30 44c0-4 1-7 3-9" stroke="#16a34a" stroke-width="2.2" fill="none" stroke-linecap="round"/>' +
    '<g><circle cx="70" cy="16" r="4.6" fill="#c084fc"/><circle cx="77.2" cy="23.4" r="4.6" fill="#c084fc"/><circle cx="74.2" cy="31.4" r="4.6" fill="#c084fc"/><circle cx="65.8" cy="31.4" r="4.6" fill="#c084fc"/><circle cx="62.8" cy="23.4" r="4.6" fill="#c084fc"/><circle cx="70" cy="24" r="3.8" fill="#fef08a"/></g>' +
    '<path d="M70 40c0-3.4.8-6 2.5-7.8" stroke="#16a34a" stroke-width="2" fill="none" stroke-linecap="round"/>' +
    '<path d="M104 40s-8.5-5.7-10.4-10.9c-1.1-3.7 1.1-6.6 4.4-6.6 2.2 0 4 1.2 5.2 3.2 1.2-2 3-3.2 5.2-3.2 3.3 0 5.5 2.9 4.4 6.6C111 34.3 104 40 104 40z" fill="#fb7185"/>' +
    '<path d="M126 12c3.8 3 5.4 6.7 4.2 10.5S124.4 28 120 27.5c-1.3-3.8.4-7.6 2.1-10.5s2.6-3.4 3.9-5z" fill="#fda4af"/>' +
    '<circle cx="52" cy="10" r="1.4" fill="#fbcfe8"/><circle cx="90" cy="12" r="1.4" fill="#e9d5ff"/></g>', '0 0 150 50'),
  school: S(
    '<g><g transform="rotate(-24 32 24)"><rect x="28" y="6" width="8" height="30" rx="2" fill="#fbbf24"/><path d="M28 6l4-4.5L36 6z" fill="#f8fafc"/><path d="M30.8 3.2 32 2l1.2 1.2z" fill="#1f2937"/><rect x="28" y="32" width="8" height="4" fill="#ef4444"/></g>' +
    '<path d="M52 38V22a4 4 0 0 1 4-4h18v22H56a4 4 0 0 1-4-4z" fill="#3b82f6"/><path d="M56 40a4 4 0 0 1 0-8h18" stroke="#bfdbfe" stroke-width="1.8" fill="none"/>' +
    '<path d="M96 12l18 6-18 6-6-2.6V26l-6-3.2z" fill="#60a5fa"/><path d="M90 21.4V26c0 2.4 12 2.4 12 0v-4.2" fill="none" stroke="#2563eb" stroke-width="1.6"/>' +
    '<path d="M122 34l14 4.5-8.5 2-2 5z" fill="#e2e8f0"/><path d="M122 34l14 4.5-8.5 2z" fill="#93c5fd"/>' +
    '<path d="M16 10l1.1 3.7 3.9 1.1-3.9 1.1-1.1 3.9-1.1-3.9-3.9-1.1 3.9-1.1z" fill="#fde68a"/></g>', '0 0 150 50'),
  winter: S(
    '<g stroke="#e0f2fe" stroke-width="2" stroke-linecap="round" fill="none"><path d="M30 8v32M30 8l-4 4M30 8l4 4M30 40l-4-4M30 40l4-4M16.1 16l27.8 16M16.1 16l6 .3M43.9 32l-6-.3M43.9 16l-27.8 16M43.9 16l-6 .3M16.1 32l6-.3"/></g>' +
    '<g stroke="#bae6fd" stroke-width="1.6" stroke-linecap="round" fill="none"><path d="M72 16v20M72 16l-2.8 2.8M72 16l2.8 2.8M72 36l-2.8-2.8M72 36l2.8-2.8M63.3 21l17.4 10M63.3 21l3.8.2M80.7 31l-3.8-.2M80.7 21l-17.4 10M80.7 21l-3.8.2M63.3 31l3.8-.2"/></g>' +
    '<g><circle cx="108" cy="30" r="10" fill="#f8fafc"/><circle cx="108" cy="16" r="7" fill="#f8fafc"/><circle cx="105.5" cy="14.5" r=".9" fill="#0f172a"/><circle cx="110.5" cy="14.5" r=".9" fill="#0f172a"/><path d="M108 17l3.5 1-3.5 1z" fill="#f97316"/><path d="M101 26l-6-4M115 26l6-4" stroke="#92400e" stroke-width="1.7" stroke-linecap="round"/><circle cx="108" cy="27" r="1.1" fill="#0f172a"/><circle cx="108" cy="31.5" r="1.1" fill="#0f172a"/><path d="M101 20.5h14" stroke="#ef4444" stroke-width="3" stroke-linecap="round"/><path d="M112 20.5l3 6" stroke="#ef4444" stroke-width="3" stroke-linecap="round"/></g>' +
    '<path d="M126 44c5-2.2 10-2.2 15 0M8 46c5-2.2 10-2.2 15 0" stroke="#e0f2fe" stroke-width="1.7" fill="none" stroke-linecap="round" opacity=".8"/></g>', '0 0 150 50'),
  autumn: S(
    '<g><path d="M30 6C18 6 10 14 10 26c12 0 20-8 20-20z" fill="#d97706"/><path d="M30 6c-6 6-12 12-18 18" stroke="#92400e" stroke-width="1.5" fill="none"/>' +
    '<path d="M58 12c6 5 8.4 10.8 6 16.8s-8.4 8.4-12 7.2c-2.4-4.8.4-10.8 2.4-15.6S56.6 14.4 58 12z" fill="#ea580c"/>' +
    '<path d="M90 8C80 8 73 15 73 25c10 0 17-7 17-17z" fill="#b45309"/><path d="M90 8c-5 5-10 10-15 15" stroke="#78350f" stroke-width="1.4" fill="none"/>' +
    '<path d="M112 16c5 4 7 9 5 14s-7 7-10 6c-2-4 .4-9 2-13s2.4-5 3-7z" fill="#f59e0b"/>' +
    '<path d="M12 42c5-2.2 10-2.2 15 0M96 44c5-2.2 10-2.2 15 0" stroke="#fcd34d" stroke-width="1.6" fill="none" stroke-linecap="round" opacity=".8"/></g>', '0 0 150 50'),
  custom: S(
    '<g><path d="M28 8l2.4 8.2L38.6 18.6l-8.2 2.4L28 29.2l-2.4-8.2L17.4 18.6l8.2-2.4z" fill="#fcd34d"/>' +
    '<path d="M60 22l1.7 5.8 5.8 1.7-5.8 1.7L60 37l-1.7-5.8-5.8-1.7 5.8-1.7z" fill="#93c5fd"/>' +
    '<path d="M90 10l1.7 5.8 5.8 1.7-5.8 1.7L90 25l-1.7-5.8-5.8-1.7 5.8-1.7z" fill="#f9a8d4"/>' +
    '<path d="M118 26l2.2 7.4 7.4 2.2-7.4 2.2-2.2 7.4-2.2-7.4-7.4-2.2 7.4-2.2z" fill="#5eead4"/></g>', '0 0 150 50')
};

/* ---- themes ---- */
const THEMES = {
  christmas: { label: 'الكريسماس', icon: '🎄', decor: DECOR.christmas,
    particles: [['snowflake', 'fall'], ['snowflakeBlue', 'fall'], ['gift', 'fall'], ['giftGreen', 'fall'], ['candy', 'fall'], ['star4', 'fall'], ['tree', 'fall'], ['hat', 'fall']],
    copy: { text: 'عروض الكريسماس وصلت 🎄 هدايا لكل حبايبك', btn: 'لفّ الهدايا', msg: 'كريسماس سعيد 🎅 كل سنة وأنتم طيبين', campaign: 'خصم على قسم الهدايا + تغليف هدية مجاني مع كل أوردر' } },
  newyear: { label: 'رأس السنة', icon: '🎆', decor: DECOR.newyear,
    particles: [['confettiG', 'fall'], ['confettiV', 'fall'], ['confettiR', 'fall'], ['confettiT', 'fall'], ['star4', 'fall'], ['bubble', 'fall'], ['spark', 'twinkle']],
    copy: { text: 'سنة جديدة.. عروض جديدة 🎆 خصومات بداية السنة', btn: 'شوف العروض', msg: 'كل سنة وأنتم طيبين 🎉', campaign: 'خصم ترحيبي أول أسبوع في السنة + كوبون سنة جديدة' } },
  ramadan: { label: 'رمضان', icon: '🌙', decor: DECOR.ramadan,
    particles: [['crescent', 'fall'], ['star8', 'fall'], ['lantern', 'fall'], ['star4White', 'twinkle'], ['star4', 'twinkle']],
    copy: { text: 'رمضان كريم 🌙 عروضنا مستنياكم طول الشهر', btn: 'تسوق الآن', msg: 'رمضان كريم 🌙 تقبل الله طاعتكم', campaign: 'عروض يومية طول الشهر + خصم خاص وقت الإفطار والسحور' } },
  eidfitr: { label: 'عيد الفطر', icon: '✨', decor: DECOR.eidfitr,
    particles: [['star4', 'fall'], ['star8', 'fall'], ['crescent', 'fall'], ['confettiG', 'fall'], ['confettiT', 'fall'], ['giftGreen', 'fall'], ['spark', 'twinkle']],
    copy: { text: 'عيد فطر سعيد ✨ عروض العيد على كل حاجة', btn: 'عيّد بقى', msg: 'كل سنة وأنتم طيبين، عيد فطر مبارك ✨', campaign: 'خصم العيد + هدية صغيرة مع كل أوردر أيام العيد' } },
  eidadha: { label: 'عيد الأضحى', icon: '🐑', decor: DECOR.eidadha,
    particles: [['wool', 'fall'], ['crescent', 'fall'], ['star4', 'fall'], ['star8', 'fall'], ['spark', 'twinkle']],
    copy: { text: 'عيد أضحى مبارك 🐑 عروض العيد وصلت', btn: 'شوف العروض', msg: 'عيد أضحى مبارك، كل سنة وأنتم طيبين', campaign: 'باقات العيد بأسعار خاصة + تقسيط من غير فوايد' } },
  whitefriday: { label: 'الجمعة البيضاء', icon: '🏷️', decor: DECOR.whitefriday,
    particles: [['tag', 'fall'], ['percent', 'fall'], ['bagShop', 'fall'], ['confettiG', 'fall'], ['confettiR', 'fall'], ['star4', 'twinkle']],
    copy: { text: 'الجمعة البيضاء 🔥 أقوى خصومات السنة', btn: 'اقتنص العرض', msg: '', campaign: 'خصومات كبيرة + عروض فلاش كل ساعة + شحن مجاني فوق مبلغ معين' } },
  valentine: { label: 'عيد الحب', icon: '❤️', decor: DECOR.valentine,
    particles: [['heart', 'fall'], ['heartPink', 'fall'], ['petal', 'fall'], ['star4White', 'twinkle']],
    copy: { text: 'عيد حب سعيد ❤️ هدية لأغلى الناس', btn: 'اختار الهدية', msg: 'كل عام وأنتم بخير ❤️', campaign: 'خصم على الهدايا + تغليف هدية وكارت معايدة مجاني' } },
  mothers: { label: 'عيد الأم', icon: '💐', decor: DECOR.mothers,
    particles: [['flower', 'fall'], ['flowerPurple', 'fall'], ['petal', 'fall'], ['heartPink', 'fall'], ['star4White', 'twinkle']],
    copy: { text: 'عيد أم سعيد 💐 هدية تليق بماما', btn: 'هنّيها', msg: 'كل سنة وكل أم طيبة 💐', campaign: 'خصم خاص على هدايا عيد الأم + توصيل سريع يوم المناسبة' } },
  school: { label: 'العودة للمدارس', icon: '🎒', decor: DECOR.school,
    particles: [['pencil', 'fall'], ['plane', 'fall'], ['book', 'fall'], ['star4', 'fall'], ['confettiT', 'fall']],
    copy: { text: 'العودة للمدارس 🎒 جهّز كل مستلزماتك من مكان واحد', btn: 'جهّز شنطتك', msg: '', campaign: 'خصم طلابي + باقات مستلزمات المدارس والجامعات' } },
  winter: { label: 'الشتاء', icon: '❄️', decor: DECOR.winter,
    particles: [['snowflake', 'fall'], ['snowflakeBlue', 'fall'], ['mitten', 'fall'], ['star4White', 'twinkle']],
    copy: { text: 'عروض الشتاء ❄️ دفّى نفسك بأحدث الأجهزة', btn: 'تسوق الآن', msg: '', campaign: 'عروض شتوية لفترة محدودة + خصم على الإكسسوارات' } },
  autumn: { label: 'الخريف', icon: '🍂', decor: DECOR.autumn,
    particles: [['leaf1', 'fall'], ['leaf2', 'fall'], ['star4', 'twinkle']],
    copy: { text: 'عروض الخريف 🍂 أسعار هادية وأجواء أحلى', btn: 'تسوق الآن', msg: '', campaign: 'تخفيضات نهاية الموسم' } },
  custom: { label: 'مخصص', icon: '⭐', decor: DECOR.custom,
    particles: [['star4', 'fall'], ['star4White', 'twinkle'], ['confettiG', 'fall']],
    copy: { text: '', btn: 'اكتشف الآن', msg: '', campaign: '' } }
};
const EFFECT_THEME = { snow: 'winter', hearts: 'valentine', spring: 'mothers', autumn: 'autumn', ramadan: 'ramadan', eid: 'eidfitr', confetti: 'newyear' };

function resolveTheme(v) {
  v = String(v || '');
  if (THEMES[v]) return v;
  if (EFFECT_THEME[v]) return EFFECT_THEME[v];
  return '';
}
const decor = key => (THEMES[key] && THEMES[key].decor) || '';
const icon = key => (THEMES[key] && THEMES[key].icon) || '⭐';
/* Small SVG badge shown inside the banner copy (no emoji, so it never renders as a box). */
const ICON_SHAPE = { christmas: 'tree', newyear: 'star4', ramadan: 'lantern', eidfitr: 'star8', eidadha: 'wool', whitefriday: 'tag', valentine: 'heart', mothers: 'flower', school: 'pencil', winter: 'snowflake', autumn: 'leaf1', custom: 'star4' };
const decorIcon = key => SHAPES[ICON_SHAPE[key]] || SHAPES.star4;

/* Build slow, gentle themed particles inside `layer`. Kinds: fall (default), twinkle (in place), float (rise). */
function spawn(layer, themeKey, count) {
  const t = THEMES[themeKey] || THEMES.custom;
  const list = t.particles;
  const frag = document.createDocumentFragment();
  for (let i = 0; i < count; i++) {
    const [shape, kind] = list[i % list.length];
    const s = document.createElement('span');
    s.className = 'occ-p occ-p-' + kind;
    s.style.backgroundImage = uri(SHAPES[shape] || SHAPES.star4);
    if (kind === 'twinkle') {
      s.style.setProperty('--x', (Math.random() * 100).toFixed(1) + 'vw');
      s.style.setProperty('--y', (Math.random() * 82).toFixed(1) + 'vh');
      s.style.setProperty('--size', (7 + Math.random() * 9).toFixed(0) + 'px');
      s.style.setProperty('--duration', (2.6 + Math.random() * 2.6).toFixed(2) + 's');
      s.style.setProperty('--delay', (-Math.random() * 5).toFixed(2) + 's');
    } else if (kind === 'float') {
      s.style.setProperty('--x', (Math.random() * 100).toFixed(1) + 'vw');
      s.style.setProperty('--size', (10 + Math.random() * 18).toFixed(0) + 'px');
      s.style.setProperty('--duration', (16 + Math.random() * 12).toFixed(2) + 's');
      s.style.setProperty('--delay', (-Math.random() * 20).toFixed(2) + 's');
      s.style.setProperty('--sway', (14 + Math.random() * 26).toFixed(0) + 'px');
    } else {
      s.style.setProperty('--x', (Math.random() * 100).toFixed(1) + 'vw');
      s.style.setProperty('--size', (11 + Math.random() * 19).toFixed(0) + 'px');
      s.style.setProperty('--duration', (17 + Math.random() * 13).toFixed(2) + 's');
      s.style.setProperty('--delay', (-Math.random() * 22).toFixed(2) + 's');
      s.style.setProperty('--sway', (16 + Math.random() * 30).toFixed(0) + 'px');
      s.style.setProperty('--rot', ((Math.random() * 44 - 22).toFixed(0)) + 'deg');
    }
    frag.appendChild(s);
  }
  layer.appendChild(frag);
}

/* Pause every particle layer while the tab is hidden (one global listener). */
let pauseWired = false;
function wireAutoPause() {
  if (pauseWired) return; pauseWired = true;
  document.addEventListener('visibilitychange', () => {
    document.body.classList.toggle('occ-fx-paused', document.hidden);
  });
}

window.OccasionFX = { THEMES, SHAPES, EFFECT_THEME, resolveTheme, decor, icon, decorIcon, spawn, wireAutoPause };
})();
