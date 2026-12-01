# v2.9.6 - full visual theme per occasion

Every occasion now has its own complete look: banner colors and decorations, slow themed particles, themed greeting, and ready Egyptian-Arabic copy with a campaign suggestion.

- Themes: Christmas (Santa, tree, gifts, sleigh with reindeer), New Year (fireworks, confetti), Ramadan (lantern, crescent, stars), Eid al-Fitr, Eid al-Adha (sheep, crescent), White Friday (tags, %, bags), Valentine (hearts, rose), Mother's Day (flowers), Back to school (pencil, books, plane), Winter (snowflakes, snowman), Autumn (leaves), and a neutral custom theme.
- Banner: themed gradient, inline-SVG illustration, themed icon and CTA. If the admin uploads his own background image, the illustration hides so it never clashes. All visuals are inline SVG (no emoji graphics, no external images, nothing renders as a box).
- Particles: slow (17-30s), gentle sway, varied sizes; some themes mix twinkling stars. CSS transform/opacity only, pauses when the tab is hidden, reduced count on low-end devices, fully off under Reduce Motion.
- Admin: each occasion has a "شكل المناسبة (الثيم)" dropdown, a campaign suggestion tip per preset, and the banner/effect previews show the real themed look (same code as the storefront). New presets: Christmas and Autumn; every preset now fills themed copy, button text and greeting.
- Server: occasions store a whitelisted `theme`; /api/settings now returns promoBannerTheme and seasonalTheme for the active occasions (theme > preset > effect fallback). Old saved occasions without a theme keep working, derived from their preset/effect.
- New files: occasions-themes.js (shared registry), occasions-themes.css. Included on all storefront pages and admin. sw cache: technology-store-v11-9-6-occasion-themes.
