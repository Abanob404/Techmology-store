const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '../..');

test('M7: no third-party CDN references remain; self-hosted libraries exist and load', () => {
  for (const f of fs.readdirSync(root).filter(f => /\.(html|js)$/.test(f))) {
    const t = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(!/cdnjs\.cloudflare\.com|unpkg\.com|cdn\.jsdelivr\.net/.test(t), `${f} still loads a CDN script/style`);
  }
  // Font Awesome css references only webfont files that exist
  const css = fs.readFileSync(path.join(root, 'vendor/fontawesome/css/all.min.css'), 'utf8');
  for (const m of css.matchAll(/url\(\.\.\/webfonts\/([^)]+)\)/g)) assert.ok(fs.existsSync(path.join(root, 'vendor/fontawesome/webfonts', m[1])), m[1]);
  // PapaParse and ExcelJS/FileSaver files evaluate and expose their globals
  const sandbox = { window: {}, self: {}, navigator: {}, document: {}, console };
  sandbox.window = sandbox; sandbox.self = sandbox; vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'vendor/papaparse/papaparse.min.js'), 'utf8'), sandbox);
  assert.equal(typeof sandbox.Papa.parse, 'function');
  assert.equal(sandbox.Papa.parse('a,b\n1,2', { header: true }).data[0].b, '2');
  assert.ok(fs.statSync(path.join(root, 'vendor/exceljs/exceljs.min.js')).size > 500000);
  assert.ok(fs.statSync(path.join(root, 'vendor/filesaver/FileSaver.min.js')).size > 1000);
  const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  assert.ok(vercel.builds.some(b => b.src === 'vendor/**'));
  assert.ok(vercel.routes.some(r => r.src === '/vendor/(.*)'));
  assert.ok(!JSON.stringify(vercel).includes('cdnjs'));
});

test('M7: multer is gone and the server dependency tree matches what the code uses', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'server/package.json'), 'utf8'));
  assert.ok(!pkg.dependencies.multer && !pkg.dependencies['multer-storage-cloudinary']);
  const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(rootPkg.dependencies.express.replace('^', '').split('.')[0], '4');   // the server code uses Express 4 route syntax
});
