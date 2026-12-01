import pathlib, sys
sys.path.insert(0, '/tmp/build/scripts')
from importlib.machinery import SourceFileLoader
# reuse the icon paths from replace-fa-icons.py
src = pathlib.Path('/tmp/build/scripts/replace-fa-icons.py').read_text(encoding='utf-8')
ns = {}
exec(src.split('# --- maintenance.html')[0].replace("ROOT = pathlib.Path('/tmp/build')", "ROOT = pathlib.Path('/tmp/build')"), ns)
P, svg = ns['P'], ns['svg']

repl = {
    '<i class="fas fa-map-marker-alt"></i>': svg('pin', 18),
    '<i class="fas fa-phone-alt"></i>': svg('phone', 18),
    '<i class="fas fa-envelope"></i>': svg('mail', 18),
    '<i class="fab fa-whatsapp text-xl"></i>': svg('whatsapp'),
    '<i class="fab fa-facebook-f text-xl"></i>': svg('facebook'),
    '<i class="fab fa-telegram-plane text-xl"></i>': svg('telegram'),
    '<i class="fab fa-instagram text-xl"></i>': svg('instagram'),
    '<i class="fab fa-tiktok text-xl"></i>': svg('tiktok'),
    '<i class="fab fa-twitter text-xl"></i>': svg('x'),
}
ROOT = pathlib.Path('/tmp/build')
for page in ['index.html', 'products_page.html', 'services.html', 'maintenance.html', 'programs.html', 'program.html']:
    p = ROOT / page
    h = p.read_text(encoding='utf-8')
    n = 0
    for old, new in repl.items():
        n += h.count(old)
        h = h.replace(old, new)
    p.write_text(h, encoding='utf-8')
    print(page, 'replaced', n)
