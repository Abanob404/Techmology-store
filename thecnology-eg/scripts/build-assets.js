#!/usr/bin/env node
/**
 * v2.9.15 asset builder.
 *
 * Produces the two files the pages actually load:
 *   bundle/<name>.min.css   one minified stylesheet per page group (same cascade order as the old <link> list)
 *   <file>.min.js           minified copy of each hand-written script
 *
 * Source files stay untouched; edit those, then run:
 *   node scripts/build-assets.js
 * Requires terser + clean-css (npm i -D terser clean-css).
 */
const fs = require('fs');
const path = require('path');
const CleanCSS = require('clean-css');
const { minify } = require('terser');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const VERSION = '2.9.24';

// Exact stylesheet order each page used before the bundle, so the cascade is unchanged.
const COMMON = [
  'fonts/fonts.css',
  'style.css',
  'theme.css',
  'occasions-themes.css',
  'tour.css'
];

const CSS_GROUPS = {
  // index.html + products_page.html
  catalog: [...COMMON, 'enhancements.css', 'redesign-tokens.css', 'redesign.css', 'redesign-app.css', 'share.css'],
  // services.html
  services: [...COMMON, 'redesign-tokens.css', 'redesign.css', 'redesign-app.css', 'share.css'],
  // maintenance.html
  maintenance: [...COMMON, 'maintenance.css', 'redesign-tokens.css', 'redesign.css', 'redesign-app.css', 'share.css'],
  // programs.html + program.html
  programs: [...COMMON, 'programs.css', 'redesign-tokens.css', 'redesign.css', 'redesign-app.css', 'share.css']
};

const JS_FILES = ['catalog-core.js', 'app.js', 'share.js', 'tour.js', 'merch-ranking.js', 'occasions-themes.js', 'maintenance.js', 'programs.js'];

for (const [name, files] of Object.entries(CSS_GROUPS)) {
  const source = files.map((f) => `/* ${f} */\n` + read(f)).join('\n');
  const out = new CleanCSS({ level: { 1: { all: true }, 2: { all: false, mergeSemantically: false } } }).minify(source);
  if (out.errors && out.errors.length) {
    console.error('CSS error in', name, out.errors);
    process.exit(1);
  }
  const target = path.join(root, `bundle-${name}.min.css`);
  fs.writeFileSync(target, `/* Technology Store ${VERSION} - built from ${files.join(', ')} */\n` + out.styles + '\n');
  console.log('css', `bundle-${name}.min.css`, files.length, 'files', out.styles.length, 'bytes');
}

(async () => {
  for (const file of JS_FILES) {
    const code = read(file);
    const res = await minify(code, {
      compress: { passes: 2, drop_debugger: true },
      mangle: true,
      format: { comments: false }
    });
    if (!res.code) { console.error('JS minify produced nothing for', file); process.exit(1); }
    const target = path.join(root, file.replace(/\.js$/, '.min.js'));
    fs.writeFileSync(target, `/* Technology Store ${VERSION} */\n` + res.code + '\n');
    console.log('js', path.basename(target), code.length, '->', res.code.length, 'bytes');
  }
})();
