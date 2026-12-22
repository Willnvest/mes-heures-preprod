#!/usr/bin/env python3
"""Assemble index.html à partir de src/ (en-tête, moteur de calcul, application, installation)
et calcule la politique de sécurité (CSP) des trois pages : application, administration, partage.

  python build.py              assemble et met à jour les pages
  python build.py --verifier   ne modifie rien ; échoue si une page n'est pas à jour, si une bibliothèque
                               a changé ou si une ressource externe non autorisée est référencée

La CSP n'autorise que les scripts de ce site et les scripts intégrés dont l'empreinte (SHA-256) est
calculée ici : un script injecté dans une page ne s'exécute pas. Les connexions ne sont permises
que vers le projet Supabase de MES HEURES.
"""
import base64
import hashlib
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).parent
SRC = ROOT / 'src'
SUPABASE = 'mrkplkaornwpowbfyhhy.supabase.co'

# Bibliothèques servies par le site (vendor/). Mettre à jour une bibliothèque = remplacer le fichier
# depuis sa source officielle, puis corriger son empreinte ici.
VENDOR = {
    'supabase.js': ('@supabase/supabase-js 2.49.4 (npm, dist/umd)', 'fda9d67f80cce4074f78d6373bb136e84c34cb235b8a91c5e4284068da6ddc42'),
    'xlsx.full.min.js': ('SheetJS 0.20.3 (cdn.sheetjs.com)', 'cc015130aa8521e7f088f88898eba949ccdcbfb38df0bd129b44b7273c3a6f41'),
    'jspdf.umd.min.js': ('jsPDF 4.2.1 (npm)', 'e6551fcdc32f09d6853b2c5126d18d01d9447e0da618a41a11ebeee0f6c20d54'),
    'jspdf.plugin.autotable.min.js': ('jspdf-autotable 5.0.9 (npm)', '83dd8e5ae29436bd3d3ef4f4a915125b3951264994c25de0359d3fbd105abe15'),
    'manrope-latin.woff2': ('Manrope, police variable, jeu latin (Google Fonts, SIL OFL 1.1)', '8c2def024c1bf31aacf3624ae3c4d701269b4ec3dc765c04830839f0d36b2d9e'),
}
# Bibliothèques de MONEY COACH (coach/lib/), chargées seulement à la lecture d'un relevé PDF ou d'une photo.
# pdf.js 6.5.438 (Mozilla, Apache 2.0, npm pdfjs-dist, build « legacy ») ; Tesseract.js 7.0.0 et son cœur 7.0.0
# (Apache 2.0, npm) ; modèle français « 4.0.0_best_int » (npm @tesseract.js-data/fra 1.0.0). Aucun appel externe.
COACH_LIB = {
    'lang/fra.traineddata.gz': 'd611139672b3752c7097e671e4a1d9209dfd37f2aeb081ef6487fba3351e9255',
    'pdf.min.js': '522ad2c83bc8a0010e7f0cc60d0892b77c8d2bf2c9702dc12288311d94270f42',
    'pdf.worker.min.js': 'b4c8353ded0d88d2e2009574a29eb4e0c3ff7e942ecdf51ef5f71566a9667f31',
    'tesseract-core/tesseract-core-lstm.wasm.js': 'eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680',
    'tesseract-core/tesseract-core-relaxedsimd-lstm.wasm.js': '861a536cf9ef8e63cb644d57bab39c388f37f7d6b6f60024b741c5f6b39a59b3',
    'tesseract-core/tesseract-core-simd-lstm.wasm.js': 'c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38',
    'tesseract-worker.min.js': '576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d',
    'tesseract.min.js': '000c27d9cd0def655f77b36c72a389c0ab13793aa31cb4d7aab56d09c0afbc7e',
}

BASE = ("default-src 'none'; base-uri 'none'; object-src 'none'; form-action 'self'; "
        "style-src 'self' 'unsafe-inline'; font-src 'self'; manifest-src 'self'; ")
CONNECT = f"connect-src 'self' https://{SUPABASE} wss://{SUPABASE}; "
PAGES = {
    'index.html': BASE + CONNECT + "img-src 'self' data: blob:; worker-src 'self'; script-src 'self' {h}",
    'admin/index.html': BASE + CONNECT + "img-src 'self' data: blob:; script-src 'self' {h}",
    'partage/index.html': BASE + "img-src 'self'; script-src {h}",
    # MONEY COACH (bêta privée) : aucun script intégré, uniquement des fichiers du site.
    'coach/index.html': BASE + CONNECT + "img-src 'self' data: blob:; worker-src 'self'; script-src 'self' {h}",
}
# Seules ressources externes acceptées dans les pages (liens cliquables et adresses du serveur).
EXTERNES_AUTORISES = re.compile(r'https://(' + re.escape(SUPABASE) + r'|supabase\.com/dashboard|willnvest\.github\.io|mesheures\.willnvest\.fr)')
CHARGEMENT_EXTERNE = re.compile(r'''(<script[^>]+src=["']https?:|<link[^>]+href=["']https?://[^"']*(fonts|cdn)|\.src\s*=\s*['"]https?:)''', re.I)


def assemble():
    read = lambda n: (SRC / n).read_text(encoding='utf-8')
    esc = lambda t: t.replace('</script', '<\\/script')
    return read('head.html') + esc(read('engine.js')) + '\n' + esc(read('app.js')) + '\n\n' + read('pwa.js')


def with_csp(html, template):
    """Place la CSP dans la balise prévue (contenu __CSP__ ou CSP précédente), avec les empreintes des scripts intégrés."""
    scripts = re.findall(r'<script>(.*?)</script>', html, re.S)
    hashes = ' '.join("'sha256-%s'" % base64.b64encode(hashlib.sha256(s.replace('\r\n', '\n').encode()).digest()).decode() for s in scripts)
    csp = template.format(h=hashes).strip()
    new, n = re.subn(r'(<meta http-equiv="Content-Security-Policy" content=")[^"]*(">)', lambda m: m.group(1) + csp + m.group(2), html, count=1)
    if n != 1:
        raise SystemExit('Balise CSP absente')
    return new


def pages():
    out = {}
    for name, template in PAGES.items():
        html = assemble() if name == 'index.html' else (ROOT / name).read_text(encoding='utf-8')
        out[name] = with_csp(html, template)
    return out


def verifier():
    erreurs = []
    for name, html in pages().items():
        if (ROOT / name).read_text(encoding='utf-8') != html:
            erreurs.append(f'{name} n\'est pas à jour : lancer python build.py')
        for texte in {html, (ROOT / name).read_text(encoding='utf-8')}:
            for m in CHARGEMENT_EXTERNE.finditer(texte):
                erreurs.append(f'{name} charge une ressource externe : {m.group(0)[:80]}')
    for f in sorted((ROOT / 'coach').glob('*.js')):
        texte = f.read_text(encoding='utf-8')
        for m in CHARGEMENT_EXTERNE.finditer(texte):
            erreurs.append(f'coach/{f.name} charge une ressource externe : {m.group(0)[:80]}')
        for u in re.findall(r"fetch\(\s*['\"](https?://[^'\"]+)", texte):
            erreurs.append(f'coach/{f.name} appelle une adresse externe : {u}')
    if re.search(r'<script>', (ROOT / 'coach' / 'index.html').read_text(encoding='utf-8')):
        erreurs.append('coach/index.html contient un script intégré (interdit : tout script doit être un fichier)')
    for f in [ROOT / 'sw.js']:
        for u in re.findall(r"'(https?://[^']+)'", f.read_text(encoding='utf-8')):
            erreurs.append(f'sw.js met en cache une ressource externe : {u}')
    for nom, (origine, attendu) in VENDOR.items():
        p = ROOT / 'vendor' / nom
        if not p.exists():
            erreurs.append(f'vendor/{nom} absent ({origine})')
            continue
        h = hashlib.sha256(p.read_bytes()).hexdigest()
        if h != attendu:
            erreurs.append(f'vendor/{nom} : empreinte {h} différente de celle attendue ({origine})')
    lib = ROOT / 'coach' / 'lib'
    for nom, attendu in COACH_LIB.items():
        p = lib / nom
        if not p.exists():
            erreurs.append(f'coach/lib/{nom} absent')
        elif hashlib.sha256(p.read_bytes()).hexdigest() != attendu:
            erreurs.append(f'coach/lib/{nom} : empreinte différente de celle attendue')
    if lib.exists():
        for p in lib.rglob('*'):
            r = p.relative_to(lib).as_posix()
            if p.is_file() and r not in COACH_LIB and not p.name.startswith('LICENCE'):
                erreurs.append(f'coach/lib/{r} : fichier non déclaré')
    for e in erreurs:
        print('ÉCHEC :', e)
    if erreurs:
        sys.exit(1)
    print(f'OK : {len(PAGES)} pages à jour avec leur CSP, {len(VENDOR) + len(COACH_LIB)} bibliothèques intactes, aucune ressource externe.')


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    if '--verifier' in sys.argv:
        verifier()
    else:
        for name, html in pages().items():
            (ROOT / name).write_text(html, encoding='utf-8', newline='')
            print(name, len(html))
