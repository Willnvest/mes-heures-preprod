// MONEY COACH — ouverture des fichiers de relevé, entièrement sur l'appareil (aucun envoi).
// Texte (CSV, TXT, OFX, QIF, XML camt), tableurs (Excel, OpenOffice : SheetJS déjà présent dans vendor/),
// PDF (pdf.js : texte, et reconnaissance de texte si la page est une image scannée),
// photos et captures (Tesseract : reconnaissance de texte en français).
// Les bibliothèques lourdes ne sont chargées qu'à la première utilisation.
(function () {
  'use strict';
  const R = self.MCReleves;
  const LIB = new URL('lib/', document.baseURI).href;
  const MAX = 20 * 1024 * 1024;
  const EXT = {
    texte: ['csv', 'txt', 'tsv', 'tab', 'dat', 'ofx', 'qfx', 'qif', 'xml', 'sta', 'json'],
    tableur: ['xlsx', 'xls', 'xlsm', 'xlsb', 'ods', 'fods', 'numbers'],
    pdf: ['pdf'],
    image: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'avif'],
    page: ['html', 'htm', 'mht'],
  };
  const ACCEPT = Object.values(EXT).flat().map((e) => '.' + e).join(',') + ',image/*,text/*,application/pdf';
  const extension = (n) => (String(n).toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
  function genre(f) {
    const e = extension(f.name), t = f.type || '';
    for (const [g, l] of Object.entries(EXT)) if (l.includes(e)) return g;
    if (t.startsWith('image/')) return 'image';
    if (t === 'application/pdf') return 'pdf';
    if (t.startsWith('text/')) return 'texte';
    return null;
  }

  // Texte : UTF-8, ou Windows-1252 (fréquent pour les exports des banques françaises).
  async function texteDe(f) {
    const buf = await f.arrayBuffer();
    let t = new TextDecoder('utf-8').decode(buf);
    if (/\ufffd/.test(t)) { try { t = new TextDecoder('windows-1252').decode(buf); } catch (e) { /* garde l'UTF-8 */ } }
    return t;
  }
  function charger(src, globale) {
    if (self[globale]) return Promise.resolve(self[globale]);
    return new Promise((ok, ko) => {
      const s = document.createElement('script');
      s.src = src; s.onload = () => (self[globale] ? ok(self[globale]) : ko(new Error('Bibliothèque illisible.')));
      s.onerror = () => ko(new Error('Impossible de charger le lecteur. Vérifiez la connexion et réessayez.'));
      document.head.appendChild(s);
    });
  }

  // ---------- Tableurs ----------
  async function lireTableur(f) {
    const X = await charger(new URL('../vendor/xlsx.full.min.js', document.baseURI).href, 'XLSX');
    const wb = X.read(new Uint8Array(await f.arrayBuffer()), { type: 'array', cellDates: true });
    let dernier = null;
    for (const nom of wb.SheetNames) {
      // Valeurs brutes : une date reste une date (pas de texte au format américain), un nombre reste un nombre.
      const brutes = X.utils.sheet_to_json(wb.Sheets[nom], { header: 1, raw: true, defval: '' });
      const lignes = brutes.map((l) => l.map((v) => (v instanceof Date ? isoDe(v) : typeof v === 'number' ? String(v) : v)));
      const r = R.lireTableau(lignes);
      if (r.ok && r.operations.length) return r;
      const libre = R.lireReleve(lignes.map((l) => l.join(' ')), aujourdhui());
      if (libre.ok) return libre;
      dernier = r;
    }
    return dernier || { ok: false, raison: 'Classeur vide.' };
  }

  // Date d'une cellule → AAAA-MM-JJ (midi ajouté : évite le jour d'avant à cause du fuseau horaire).
  function isoDe(d) { const x = new Date(d.getTime() + 12 * 3600 * 1000); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); }

  // ---------- PDF ----------
  let pdfjs = null;
  async function pdf() {
    if (pdfjs) return pdfjs;
    pdfjs = await import(LIB + 'pdf.min.js');
    pdfjs.GlobalWorkerOptions.workerSrc = LIB + 'pdf.worker.min.js';
    return pdfjs;
  }
  // Regroupe les morceaux de texte d'une page en lignes de mots avec leur position horizontale (0 à 1).
  function lignesDePage(items, largeur, hauteur = 0, decalage = 0) {
    const morceaux = items.filter((it) => it.str && it.str.trim()).map((it) => ({ s: it.str, x: it.transform[4], y: it.transform[5], l: it.width || 0, h: Math.abs(it.transform[3]) || 8 }));
    morceaux.sort((a, b) => b.y - a.y || a.x - b.x);
    const lignes = [];
    for (const m of morceaux) {
      const l = lignes.find((x) => Math.abs(x.y - m.y) <= Math.max(2, m.h * 0.45));
      if (l) l.m.push(m); else lignes.push({ y: m.y, m: [m] });
    }
    lignes.sort((a, b) => b.y - a.y);
    return lignes.map((l) => {
      l.m.sort((a, b) => a.x - b.x);
      const mots = [];
      let finPrec = -Infinity;
      for (const m of l.m) {
        const parts = m.s.split(/\s+/).filter(Boolean);
        const colle = !/^\s/.test(m.s) && mots.length && m.x - finPrec < Math.max(1, m.h * 0.15);
        const n = m.s.length || 1;
        let pos = 0;
        parts.forEach((p, i) => {
          const debut = m.s.indexOf(p, pos); pos = debut + p.length;
          const centre = m.x + ((debut + p.length / 2) / n) * m.l;
          if (i === 0 && colle) { const d = mots[mots.length - 1]; d.t += p; d.x = Math.min(1, centre / largeur); }
          else mots.push({ t: p, x: Math.min(1, Math.max(0, centre / largeur)) });
        });
        finPrec = m.x + m.l;
      }
      return { texte: mots.map((w) => w.t).join(' '), mots, y: decalage + (hauteur - l.y) };
    });
  }
  async function lirePDF(f, progres) {
    const lib = await pdf();
    const tache = lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false, disableFontFace: true, useSystemFonts: false });
    const doc = await tache.promise;
    const n = Math.min(doc.numPages, 40);
    const lignes = [];
    let ocr = 0;
    for (let p = 1; p <= n; p++) {
      progres('Lecture de la page ' + p + ' sur ' + n + '…');
      const page = await doc.getPage(p);
      const vue = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const texte = tc.items.map((i) => i.str || '').join('').replace(/\s/g, '');
      if (texte.length >= 30) { lignes.push(...lignesDePage(tc.items, vue.width, vue.height, p * 100000)); continue; }
      // Page scannée (image) : on la dessine puis on reconnaît le texte.
      ocr++;
      const echelle = Math.min(3, 2000 / vue.width);
      const v2 = page.getViewport({ scale: echelle });
      const c = document.createElement('canvas'); c.width = Math.ceil(v2.width); c.height = Math.ceil(v2.height);
      await page.render({ canvasContext: c.getContext('2d'), viewport: v2 }).promise;
      nettoyer(c);
      lignes.push(...(await reconnaitre(c, (x) => progres('Page ' + p + ' sur ' + n + ' (scannée) : ' + x), p * 100000)));
    }
    try { await (typeof tache.destroy === 'function' ? tache.destroy() : doc.cleanup && doc.cleanup()); } catch (e) { /* libération de mémoire seulement */ }
    const r = R.lireReleve(lignes, aujourdhui(), { ocr: ocr > 0 });
    if (doc.numPages > n) r.avertissement = 'Seules les ' + n + ' premières pages ont été lues.';
    if (ocr) r.ocr = true;
    return r;
  }

  // ---------- Photos : reconnaissance de texte ----------
  let ocrWorker = null;
  async function travailleurOCR(progres) {
    if (ocrWorker) return ocrWorker;
    const T = await charger(LIB + 'tesseract.min.js', 'Tesseract');
    progres('Préparation de la lecture (première fois : environ 5 Mo à télécharger)…');
    ocrWorker = await T.createWorker('fra', 1, {
      workerPath: LIB + 'tesseract-worker.min.js', corePath: LIB + 'tesseract-core', langPath: LIB + 'lang',
      workerBlobURL: false, gzip: true,
      logger: (m) => { if (m.status === 'recognizing text') progres('reconnaissance du texte ' + Math.round((m.progress || 0) * 100) + ' %'); },
    });
    return ocrWorker;
  }
  async function reconnaitre(image, progres, decalage = 0) {
    const w = await travailleurOCR(progres);
    const { data } = await w.recognize(image, {}, { blocks: true });
    const largeur = image.width || (data.blocks && data.blocks[0] && data.blocks[0].bbox.x1) || 1;
    const mots = [];
    for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const m of l.words || []) {
      if (!m.text || !m.text.trim()) continue;
      mots.push({ t: m.text.trim(), x0: m.bbox.x0, x: (m.bbox.x0 + m.bbox.x1) / 2 / largeur, y: (m.bbox.y0 + m.bbox.y1) / 2, h: Math.max(4, m.bbox.y1 - m.bbox.y0) });
    }
    // Lignes reconstruites par hauteur : Tesseract découpe parfois un tableau en colonnes séparées.
    mots.sort((a, b) => a.y - b.y);
    const lignes = [];
    for (const m of mots) {
      const l = lignes.find((x) => Math.abs(x.y - m.y) <= Math.min(x.h, m.h) * 0.5);
      if (l) { l.m.push(m); l.y = (l.y * (l.m.length - 1) + m.y) / l.m.length; } else lignes.push({ y: m.y, h: m.h, m: [m] });
    }
    lignes.sort((a, b) => a.y - b.y);
    return lignes.map((l) => { l.m.sort((a, b) => a.x0 - b.x0); return { texte: l.m.map((m) => m.t).join(' '), mots: l.m.map((m) => ({ t: m.t, x: m.x })), y: decalage + l.y }; });
  }
  // Prépare la photo : bonne orientation, agrandie si petite, réduite si énorme.
  async function canevas(f) {
    let img;
    try { img = await createImageBitmap(f, { imageOrientation: 'from-image' }); }
    catch (e) {
      if (/hei[cf]$/.test(extension(f.name)) || /hei[cf]/.test(f.type)) throw new Error('Ce téléphone ne sait pas ouvrir les photos HEIC. Faites plutôt une capture d’écran du relevé, ou réglez l’appareil photo sur « le plus compatible » (JPEG).');
      return null;  // Tesseract essaiera de lire le fichier lui-même (TIFF par exemple)
    }
    // Petite capture d'écran : agrandie vers 2 400 points de large (meilleur résultat mesuré sur un relevé réel).
    const k = img.width < 2400 ? Math.min(3, 2400 / img.width) : Math.min(1, 3000 / img.width);
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
    return nettoyer(c);
  }
  // Texte en couleur (montants orange, rouges, verts) ou écran sombre : tout texte devient noir sur fond blanc.
  // On garde le canal le plus sombre de chaque point (un orange vif a peu de bleu), puis on renforce le contraste.
  function nettoyer(c) {
    const g = c.getContext('2d', { willReadFrequently: true });
    let img;
    try { img = g.getImageData(0, 0, c.width, c.height); } catch (e) { return c; }
    const p = img.data;
    let somme = 0;
    for (let i = 0; i < p.length; i += 16) somme += Math.max(p[i], p[i + 1], p[i + 2]);
    const sombre = somme / (p.length / 16) < 110;      // capture d'une appli en mode sombre : texte clair sur fond foncé
    for (let i = 0; i < p.length; i += 4) {
      let v = sombre ? 255 - Math.max(p[i], p[i + 1], p[i + 2]) : Math.min(p[i], p[i + 1], p[i + 2]);
      v = v <= 60 ? 0 : v >= 200 ? 255 : Math.round(((v - 60) * 255) / 140);
      p[i] = p[i + 1] = p[i + 2] = v;
    }
    g.putImageData(img, 0, 0);
    return c;
  }
  async function lireImage(f, progres) {
    const c = await canevas(f);
    const lignes = await reconnaitre(c || f, progres);
    const r = R.lireReleve(lignes, aujourdhui(), { ocr: true });
    r.ocr = true;
    return r;
  }

  // ---------- Page web enregistrée ----------
  async function lirePageWeb(f) {
    const doc = new DOMParser().parseFromString(await texteDe(f), 'text/html');
    const lignes = [];
    for (const tr of doc.querySelectorAll('tr')) lignes.push([...tr.querySelectorAll('th,td')].map((c) => c.textContent.trim()));
    const tab = R.lireTableau(lignes);
    if (tab.ok && tab.operations.length) return tab;
    return R.lireReleve((doc.body ? doc.body.innerText || doc.body.textContent : '').split(/\n/), aujourdhui());
  }

  function aujourdhui() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  async function lire(f, progres) {
    progres = progres || (() => {});
    if (!f) return { ok: false, raison: 'Aucun fichier.' };
    if (f.size > MAX) return { ok: false, raison: 'Fichier trop gros (20 Mo au plus).' };
    if (!f.size) return { ok: false, raison: 'Fichier vide.' };
    const g = genre(f);
    try {
      if (g === 'tableur') return await lireTableur(f);
      if (g === 'pdf') return await lirePDF(f, progres);
      if (g === 'image') { progres('Lecture de l’image…'); return await lireImage(f, progres); }
      if (g === 'page') return await lirePageWeb(f);
      // Texte, ou format inconnu qui ressemble à du texte.
      const t = await texteDe(f);
      const binaire = (t.slice(0, 2000).match(/[\u0000-\u0008\u000e-\u001f]/g) || []).length > 10;
      if (binaire) return { ok: false, raison: 'Format non reconnu. Formats acceptés : PDF, photo ou capture (JPG, PNG…), Excel, OpenOffice, CSV, OFX, QIF, XML bancaire, texte.' };
      return R.lireTexteFichier(f.name, t, aujourdhui());
    } catch (e) {
      return { ok: false, raison: (e && e.message && /HEIC|connexion|lecteur/.test(e.message)) ? e.message : 'Lecture impossible : ' + ((e && e.message) || e) + '. Si c’est un PDF protégé par mot de passe, enregistrez-en une copie sans mot de passe.' };
    }
  }
  async function liberer() { if (ocrWorker) { try { await ocrWorker.terminate(); } catch (e) { /* déjà arrêté */ } ocrWorker = null; } }

  self.MCLecteur = { lire, liberer, ACCEPT, genre };
})();
