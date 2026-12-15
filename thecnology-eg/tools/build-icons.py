#!/usr/bin/env python3
"""Regenerate the Material Symbols icon subset from the icon names the site uses.

The full icon font is 1.1 MB and the site uses about 125 of its icons. This script
finds the names actually used (in the HTML/JS, and optionally in the API data),
cuts the font down to just those, and writes the manifest the runtime guard uses.

  python3 tools/build-icons.py            # rebuild the subset + manifest
  python3 tools/build-icons.py --check    # fail loudly if a used name is not in the subset
  python3 tools/build-icons.py --from-api https://technology-store-eg.vercel.app

Run it after adding an icon anywhere in the site, then reload the page.

Needs: pip install fonttools brotli
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT_DIR = os.path.join(ROOT, 'fonts', 'MaterialSymbols')
FULL_FONT = os.path.join(FONT_DIR, 'MaterialSymbolsOutlined-full.woff2.bak')
OUT_FONT = os.path.join(FONT_DIR, 'MaterialSymbolsOutlined.woff2')
MANIFEST = os.path.join(FONT_DIR, 'icons.json')
GUARD = os.path.join(ROOT, 'icons-guard.min.js')

SKIP_DIRS = {'node_modules', 'fonts', 'vendor', '.git', 'server', 'tools'}
SKIP_FILES = {'app.min.js', 'admin.min.js', 'icons-guard.min.js'}

# class="material-symbols-outlined">name<   and   class="material-symbols-outlined">${x}<
RE_CLASS = re.compile(r'material-symbols-outlined[^>]*>\s*([A-Za-z0-9_]{2,40})\s*<')
# icon: 'name'  |  icon="name"  |  'name' as an icon field
RE_ICON_FIELD = re.compile(r"""\bicon\s*[:=]\s*['"]([a-z0-9_]{2,40})['"]""")
# any quoted string literal, used to catch icon names held in data arrays
RE_STRING = re.compile(r"""['"]([a-z][a-z0-9_]{2,39})['"]""")


def font_ligature_names(font_path):
    """Every icon name the font can draw, from its own ligature table."""
    from fontTools.ttLib import TTFont
    f = TTFont(font_path)
    cmap = f.getBestCmap()
    rev = {v: k for k, v in cmap.items()}
    names = {}
    for lookup in f['GSUB'].table.LookupList.Lookup:
        for st in lookup.SubTable:
            if st.LookupType == 7 and hasattr(st, 'ExtSubTable'):
                st = st.ExtSubTable
            for first, ligs in (getattr(st, 'ligatures', None) or {}).items():
                for lig in ligs:
                    seq = [first] + list(lig.Component)
                    word = ''.join(chr(rev[g]) for g in seq if g in rev)
                    if word:
                        names[word] = lig.LigGlyph
    return names


def source_files():
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for name in filenames:
            if name in SKIP_FILES:
                continue
            if name.endswith(('.html', '.js', '.json')) and not name.endswith('.min.js'):
                yield os.path.join(dirpath, name)


def scan(font_names):
    """Names used by the code, plus every string literal that happens to be an icon name."""
    used = {}
    for path in source_files():
        try:
            text = open(path, encoding='utf-8', errors='replace').read()
        except OSError:
            continue
        rel = os.path.relpath(path, ROOT)
        for rx, trusted in ((RE_CLASS, True), (RE_ICON_FIELD, True), (RE_STRING, False)):
            for m in rx.finditer(text):
                name = m.group(1)
                if name in font_names:
                    used.setdefault(name, set()).add(rel)
                elif trusted:
                    used.setdefault(name, set()).add(rel)
    return used


RE_FILLED = re.compile(r"'FILL'\s*1[^>]*>\s*([a-z0-9_]{2,40})\s*<")


def scan_filled():
    filled = set()
    for path in source_files():
        try:
            text = open(path, encoding='utf-8', errors='replace').read()
        except OSError:
            continue
        filled.update(RE_FILLED.findall(text))
    return filled


def api_names(base_url, font_names):
    """Icon names that live in the database (categories, settings) rather than the code."""
    found = {}
    for endpoint in ('/api/products', '/api/categories', '/api/settings'):
        try:
            with urllib.request.urlopen(base_url.rstrip('/') + endpoint, timeout=20) as r:
                payload = json.loads(r.read().decode('utf-8', 'replace'))
        except Exception as exc:                                    # noqa: BLE001
            print(f'  ! {endpoint}: {exc}')
            continue
        for m in RE_STRING.finditer(json.dumps(payload, ensure_ascii=False)):
            if m.group(1) in font_names:
                found.setdefault(m.group(1), set()).add(endpoint)
    return found


GOOGLE = 'https://fonts.googleapis.com/css2?family='
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
OUT_FILLED = os.path.join(FONT_DIR, 'MaterialSymbolsOutlined-filled.woff2')
FILLED_MARK = '.material-symbols-outlined.is-filled{font-family:\'Material Symbols Filled\'}\n'
# Only fonts.css declares faces now: the storefront pages carry the faces inline in their
# critical block, and the deferred bundles stay free of @font-face so nothing is fetched twice.
CSS_FILES = ['fonts/fonts.css']
RE_FACE = re.compile(r"@font-face\{font-family:'Material Symbols Outlined';[^}]*\}")


def fetch_subset(names, axes=None):
    """Google's subsetter keeps the ligature tables correct, which a local glyph prune does not."""
    family = 'Material+Symbols+Outlined' + (':' + axes if axes else '')
    url = f'{GOOGLE}{family}&icon_names={",".join(sorted(names))}'
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        css = r.read().decode('utf-8', 'replace')
    m = re.search(r'url\((https://fonts\.gstatic\.com[^)]+)\)', css)
    if not m:
        raise SystemExit(f'Google returned no font for {len(names)} names:\n{css[:300]}')
    req = urllib.request.Request(m.group(1), headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def patch_css(filled):
    face = ("@font-face{font-family:'Material Symbols Outlined';font-style:normal;font-weight:400;"
            "font-display:block;src:url(/fonts/MaterialSymbols/MaterialSymbolsOutlined.woff2) format('woff2')}")
    if filled:
        face += ("\n@font-face{font-family:'Material Symbols Filled';font-style:normal;font-weight:400;"
                 "font-display:block;src:url(/fonts/MaterialSymbols/MaterialSymbolsOutlined-filled.woff2) format('woff2')}")
    for rel in CSS_FILES:
        path = os.path.join(ROOT, rel)
        if not os.path.exists(path):
            continue
        text = open(path, encoding='utf-8').read()
        text, n = RE_FACE.subn(face, text, count=1)
        if n == 0:
            print(f'  ! no Material Symbols @font-face found in {rel}')
        if FILLED_MARK.strip() in text:
            text = text.replace(FILLED_MARK.strip(), '')
        if filled:
            text = text.rstrip() + '\n' + FILLED_MARK
        open(path, 'w', encoding='utf-8').write(text)


def build(names, filled):
    before = os.path.getsize(OUT_FONT) if os.path.exists(OUT_FONT) else 0
    open(OUT_FONT, 'wb').write(fetch_subset(names))
    after = os.path.getsize(OUT_FONT)
    if filled:
        open(OUT_FILLED, 'wb').write(fetch_subset(filled, axes='FILL@1'))
        print(f'filled icons: {", ".join(sorted(filled))} -> {OUT_FILLED} ({os.path.getsize(OUT_FILLED):,} bytes)')
    patch_css(filled)
    with open(MANIFEST, 'w', encoding='utf-8') as fh:
        json.dump({'generated_by': 'tools/build-icons.py', 'names': sorted(names),
                   'filled': sorted(filled)}, fh, ensure_ascii=False, indent=0)
        fh.write('\n')
    write_guard(sorted(names))
    return before, after


def write_guard(names):
    """Runtime guard: an unmapped icon must never sit on the page as a word or a blank box."""
    payload = json.dumps(names, separators=(',', ':'))
    js = """/* generated by tools/build-icons.py - do not edit */
(function () {
  var N = new Set(%(names)s);
  var FALLBACK = "help";
  var FA_SKIP = /^fa-(solid|regular|brands|fw|spin|pulse|beat|fade|shake|bounce|flip|lg|xs|sm|2x|3x|4x|5x|ul|li|border|stack|inverse)$/;

  function fixMaterial(el) {
    var name = (el.textContent || "").trim();
    if (!name || N.has(name)) return;
    el.textContent = FALLBACK;
    el.setAttribute("data-icon-missing", name);
    console.error('[icons] "' + name + '" is not in the icon subset. Run: python3 tools/build-icons.py');
  }

  // A glyph that is not in the font still has a CSS content value, so the only honest
  // test is to draw it: a missing glyph renders as .notdef, which measures the same
  // width as a codepoint nobody defines.
  var probe = null;
  function glyphMissing(el, content) {
    var hex = content.replace(/[^0-9a-fA-F]/g, "");
    if (!hex) return false;
    var cp = String.fromCharCode(parseInt(hex, 16));
    var cs = getComputedStyle(el, "::before");
    // measuring before the icon font has loaded would compare two fallback fonts and
    // report every icon as missing, so wait until the face is actually available
    if (!document.fonts.check(cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily)) return;
    if (!probe) {
      probe = document.createElement("canvas").getContext("2d");
    }
    var font = cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
    probe.font = font;
    var w = probe.measureText(cp).width;
    probe.font = font;
    var missingWidth = probe.measureText("\uE0FF").width;
    probe.font = font;
    var zero = probe.measureText("\u0000").width;
    return w === missingWidth && w !== zero;
  }

  function fixFa(el) {
    var names = [].slice.call(el.classList).filter(function (c) {
      return /^fa-[a-z0-9-]+$/.test(c) && !FA_SKIP.test(c);
    });
    if (!names.length) return;
    var content = getComputedStyle(el, "::before").content;
    var blank = !content || content === "none" || content === '""' || content === "normal";
    if (!blank && !glyphMissing(el, content)) return;
    el.setAttribute("data-fa-missing", names.join(" "));
    console.error('[icons] FontAwesome icon not in the subset: ' + names.join(" ") + '. Run: python3 tools/build-icons.py');
  }

  function scan(root) {
    if (!root.querySelectorAll) return;
    var mats = root.querySelectorAll(".material-symbols-outlined");
    for (var i = 0; i < mats.length; i++) fixMaterial(mats[i]);
    var fas = root.querySelectorAll(".fa-solid,.fas,.fa-regular,.far,.fa-brands,.fab");
    for (var j = 0; j < fas.length; j++) fixFa(fas[j]);
  }

  function boot() {
    scan(document);
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () { scan(document); });
    }
    new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var added = records[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var node = added[j];
          if (node.nodeType === 1) scan(node);
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
""" % {'names': payload}
    with open(GUARD, 'w', encoding='utf-8') as fh:
        fh.write(js)
    check = subprocess.run(['node', '--check', GUARD], capture_output=True, text=True)
    if check.returncode != 0:
        raise SystemExit('generated icon guard does not parse:\n' + check.stderr)


def check():
    lig = font_ligature_names(FULL_FONT)
    used = scan(lig)
    try:
        manifest = set(json.load(open(MANIFEST, encoding='utf-8'))['names'])
    except OSError:
        print('No icons.json yet. Run: python3 tools/build-icons.py')
        return 1
    unknown = sorted(n for n in used if n not in manifest)
    if unknown:
        print('ICON CHECK FAILED - these names are used but not in the subset:')
        for n in unknown:
            note = '' if n in lig else '  [no such glyph in the font]'
            print(f'  {n}  ({", ".join(sorted(used[n]))}){note}')
        print('\nRun: python3 tools/build-icons.py')
        return 1
    print(f'ICON CHECK OK - {len(manifest)} icons in the subset, every name used by the code is covered.')
    return 0




# ---------------------------------------------------------------------------
# Font Awesome: same idea. The stylesheet is 102 KB and the site uses a dozen
# icons from it, so we cut the two fonts and the stylesheet down to those.
# ---------------------------------------------------------------------------
FA_DIR = os.path.join(ROOT, 'vendor', 'fontawesome')
FA_CSS = os.path.join(FA_DIR, 'css', 'all.min.css')
FA_OUT = os.path.join(FA_DIR, 'css', 'subset.min.css')
FA_MANIFEST = os.path.join(FA_DIR, 'icons.json')
# The .ttf files are the pristine sources; the woff2 files are what the site serves.
# v2.9.20: the subset is written to its own file name so a cached stylesheet from an
# earlier release can never point at a font that has quietly shrunk underneath it.
FA_FACES = [('solid', 'fa-solid-900', 'Font Awesome 6 Free', 900),
            ('regular', 'fa-regular-400', 'Font Awesome 6 Free', 400),
            ('brands', 'fa-brands-400', 'Font Awesome 6 Brands', 400)]
FA_PREFIXES = {'fa-solid', 'fa-regular', 'fa-brands', 'fa-fw', 'fa-spin', 'fa-pulse',
               'fa-beat', 'fa-fade', 'fa-shake', 'fa-bounce', 'fa-flip', 'fa-lg', 'fa-xs',
               'fa-sm', 'fa-2x', 'fa-3x', 'fa-4x', 'fa-5x', 'fa-fw', 'fa-ul', 'fa-li',
               'fa-border', 'fa-pull-left', 'fa-pull-right', 'fa-stack', 'fa-inverse'}
RE_FA_TOKEN = re.compile(r'\bfa-[a-z0-9-]+')
RE_CSS_RULE = re.compile(r'([^{}]+)\{([^{}]*)\}')


def fa_rules():
    """[(selector, body)] for the stylesheet, ignoring at-rules."""
    css = open(FA_CSS, encoding='utf-8').read()
    out = []
    for sel, body in RE_CSS_RULE.findall(css):
        sel = sel.strip()
        if sel.startswith('@'):
            continue
        out.append((sel, body))
    return out


def fa_codepoints(rules, names):
    """name -> codepoint, from any selector that names it."""
    found = {}
    for sel, body in rules:
        m = re.search(r'content:\s*"\\([0-9a-fA-F]+)"', body)
        if not m:
            continue
        for part in sel.split(','):
            hit = re.search(r'\.(fa-[a-z0-9-]+)(?:::?before)?$', part.strip())
            if hit and hit.group(1) in names:
                found[hit.group(1)] = int(m.group(1), 16)
    return found


def scan_fa():
    names = set()
    for path in source_files():
        if path.endswith('.json'):
            continue
        try:
            text = open(path, encoding='utf-8', errors='replace').read()
        except OSError:
            continue
        for attr in re.findall(r'class(?:Name)?\s*=\s*["\'`]([^"\'`]*)["\'`]', text):
            for tok in RE_FA_TOKEN.findall(attr):
                if tok not in FA_PREFIXES:
                    names.add(tok)
    return names


def build_fa(names):
    from fontTools import subset as fts
    from fontTools.ttLib import TTFont
    rules = fa_rules()
    cps = fa_codepoints(rules, names)
    unknown = sorted(n for n in names if n not in cps)
    if unknown:
        print(f'  ! FontAwesome: no glyph rule for {", ".join(unknown)}')
    faces, used_cps, missing_glyphs = [], set(), []
    for style, stem, family, weight in FA_FACES:
        ttf = os.path.join(FA_DIR, 'webfonts', stem + '.ttf')
        if not os.path.exists(ttf):
            continue
        cmap = TTFont(ttf).getBestCmap()
        mine = sorted(cp for cp in cps.values() if cp in cmap)
        if not mine:
            continue
        used_cps.update(mine)
        o = fts.Options()
        o.flavor = 'woff2'
        o.layout_features = ['*']
        o.name_IDs = ['*']
        o.notdef_outline = True
        font = fts.load_font(ttf, o)
        sub = fts.Subsetter(options=o)
        sub.populate(unicodes=mine)
        sub.subset(font)
        out_name = stem + '-subset.woff2'
        out_path = os.path.join(FA_DIR, 'webfonts', out_name)
        fts.save_font(font, out_path, o)
        # verify against the file we just wrote, not against the list we started from
        built = TTFont(out_path).getBestCmap()
        lost = sorted(n for n, cp in cps.items() if cp in cmap and cp not in built)
        if lost:
            missing_glyphs.extend(lost)
        faces.append((family, weight, out_name))
        print(f'  FontAwesome {style:8s} {len(mine):2d} glyphs -> {out_name} ({os.path.getsize(out_path):,} bytes)')
        # keep the shared woff2 whole for any stylesheet from an older release
        full = TTFont(ttf)
        full.flavor = 'woff2'
        full.save(os.path.join(FA_DIR, 'webfonts', stem + '.woff2'))
    keep = []
    for sel, body in rules:
        if 'content:"\\' in body:
            hits = [n for n in names if re.search(r'\.' + re.escape(n) + r'(?:::?before)?(,|$)', sel)]
            if not hits:
                continue
        keep.append(sel + '{' + body + '}')
    head = ('/*! Font Awesome Free 6.4.0 subset. Only the icons this site uses; '
            'rebuild with: python3 tools/build-icons.py */\n')
    face_css = ''.join(
        f'@font-face{{font-family:"{fam}";font-style:normal;font-weight:{wt};'
        f'font-display:block;src:url(../webfonts/{fn}) format("woff2")}}' for fam, wt, fn in faces)
    open(FA_OUT, 'w', encoding='utf-8').write(head + face_css + '\n' + '\n'.join(keep) + '\n')
    json.dump({'generated_by': 'tools/build-icons.py',
               'icons': {n: cps[n] for n in sorted(cps)}},
              open(FA_MANIFEST, 'w', encoding='utf-8'), indent=0)
    print(f'  FontAwesome stylesheet -> {FA_OUT} ({os.path.getsize(FA_OUT):,} bytes, was {os.path.getsize(FA_CSS):,})')
    if missing_glyphs:
        raise SystemExit('FontAwesome subset is missing glyphs for: ' + ', '.join(sorted(missing_glyphs)))
    return used_cps, unknown


def check_fa():
    rules = fa_rules()
    names = scan_fa()
    cps = fa_codepoints(rules, names)
    missing = sorted(n for n in names if n not in cps)
    if missing:
        print('FONT AWESOME CHECK FAILED - used in code, no glyph rule:')
        for n in missing:
            print('  ' + n)
        print('\nRun: python3 tools/build-icons.py')
        return 1
    from fontTools.ttLib import TTFont
    cmaps = []
    for style, stem, family, weight in FA_FACES:
        path = os.path.join(FA_DIR, 'webfonts', stem + '-subset.woff2')
        if os.path.exists(path):
            cmaps.append(TTFont(path).getBestCmap())
    blank = sorted(n for n in names if cps.get(n) and not any(cps[n] in c for c in cmaps))
    if blank:
        print('FONT AWESOME CHECK FAILED - mapped in the stylesheet but the glyph is not in the font:')
        for n in blank:
            print('  ' + n)
        print('\nRun: python3 tools/build-icons.py')
        return 1
    print(f'FONT AWESOME CHECK OK - {len(names)} names used, all mapped, every glyph present in the fonts.')
    return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true', help='fail if a used icon is missing from the subset')
    ap.add_argument('--from-api', metavar='URL', help='also read icon names from the live API (categories, settings)')
    args = ap.parse_args()
    if args.check:
        rc = check()
        rc |= check_fa()
        sys.exit(rc)
    lig = font_ligature_names(FULL_FONT)
    used = scan(lig)
    if args.from_api:
        used.update({k: v for k, v in api_names(args.from_api, lig).items() if k not in used})
    names = sorted(used)
    filled = sorted(n for n in scan_filled() if n in used)
    unknown = [n for n in names if n not in lig]
    if unknown:
        print(f'  ! {len(unknown)} name(s) are not real Material Symbols icons: {", ".join(unknown)}')
    before, after = build(names, filled)
    print(f'icons: {len(names)} names -> {OUT_FONT} ({after:,} bytes, was {before:,})')
    print(f'manifest: {MANIFEST}')
    print(f'runtime guard: {GUARD}')
    print('CSS patched: ' + ', '.join(CSS_FILES))
    print('Font Awesome:')
    _, fa_unknown = build_fa(scan_fa())
    return 1 if (unknown or fa_unknown) else 0


if __name__ == '__main__':
    sys.exit(main())
