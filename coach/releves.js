// MONEY COACH — lecture des relevés bancaires (pure, testable, sans réseau).
// Formats : CSV/TXT/TSV, tableaux (Excel, OpenOffice : déjà convertis en lignes par la page), OFX/QFX, QIF,
// et texte d'un relevé PDF ou photographié (lignes avec position horizontale des mots).
// Principe : on PROPOSE des opérations ; la personne coche, corrige et valide. Un sens (dépense/rentrée)
// deviné est signalé « à vérifier ». Rien n'est inventé : une ligne illisible est écartée et comptée.
(function (racine) {
  'use strict';
  const M = typeof module !== 'undefined' && module.exports ? require('./moteur.js') : racine.MCMoteur;
  const sa = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ');
  const MOIS = { janv: 1, jan: 1, janvier: 1, fevr: 2, fev: 2, fevrier: 2, mars: 3, mar: 3, avr: 4, avril: 4, mai: 5, juin: 6, juil: 7, juillet: 7, aout: 8, sept: 9, sep: 9, septembre: 9, oct: 10, octobre: 10, nov: 11, novembre: 11, dec: 12, decembre: 12 };

  // ---------- Montants ----------
  // « 1 234,56 », « -1.234,56 », « 1,234.56 », « 65,20 € », « (65,20) », « 65,20- », « +12 ».
  function lireMontant(brut) {
    let t = String(brut == null ? '' : brut).replace(/[\u00a0\u202f\s]/g, '').replace(/€|eur$/i, '');
    if (!t) return null;
    let neg = false;
    if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
    if (/^-/.test(t) || /-$/.test(t)) neg = true;
    t = t.replace(/^[-+]|[-+]$/g, '');
    if (!/^\d[\d.,']*$/.test(t)) return null;
    const dc = Math.max(t.lastIndexOf(','), t.lastIndexOf('.'));
    let entier = t, dec = '';
    if (dc >= 0 && t.length - dc - 1 <= 2 && t.length - dc - 1 >= 1) { entier = t.slice(0, dc); dec = t.slice(dc + 1); }
    entier = entier.replace(/[.,']/g, '');
    if (!/^\d+$/.test(entier) || entier.length > 9) return null;
    const c = Number(entier) * 100 + Number((dec + '00').slice(0, 2));
    return Number.isFinite(c) ? (neg ? -c : c) : null;
  }
  // Un « mot » qui ressemble à un montant de relevé (décimales obligatoires : évite de prendre un numéro de carte).
  const RE_MONTANT = /^[-+(]?\d{1,3}(?:[ .\u00a0']?\d{3})*[.,]\d{2}\)?(?:€|eur)?[-+]?$/i;

  // ---------- Dates ----------
  // Renvoie AAAA-MM-JJ, ou null. Une date sans année reçoit l'année du relevé (ou la plus récente non future).
  function lireDate(brut, contexte) {
    const ctx = contexte || {}, auj = ctx.aujourdhui || M.iso(new Date());
    let t = sa(brut).trim();
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/) || t.match(/^(\d{4})(\d{2})(\d{2})(?:\d{6})?(?:\.\d+)?(?:\[.*\])?$/);
    if (m) return valide(+m[1], +m[2], +m[3]);
    m = t.match(/^(\d{1,2})[/.\-](\d{1,2})(?:[/.\-](\d{2,4}))?$/);
    if (m) return avecAnnee(+m[1], +m[2], m[3]);
    m = t.match(/^(\d{1,2}|1er)\s*([a-z]{3,9})\.?\s*(\d{2,4})?$/);
    if (m && MOIS[m[2]]) return avecAnnee(m[1] === '1er' ? 1 : +m[1], MOIS[m[2]], m[3]);
    return null;
    function avecAnnee(j, mo, y) {
      if (y) { y = +y; if (y < 100) y += 2000; return valide(y, mo, j); }
      let an = ctx.annee || +auj.slice(0, 4);
      let d = valide(an, mo, j);
      if (d && d > (ctx.fin || auj)) d = valide(an - 1, mo, j);
      return d;
    }
    function valide(y, mo, j) {
      if (!(y >= 1990 && y <= 2100)) return null;
      const d = new Date(y, mo - 1, j);
      return d.getMonth() === mo - 1 && d.getDate() === j ? M.iso(d) : null;
    }
  }
  const ressembleDate = (t) => /^\d{1,2}[/.\-]\d{1,2}(?:[/.\-]\d{2,4})?$/.test(t) || /^\d{4}-\d{2}-\d{2}$/.test(t);

  const IGNORER = /^(ancien|nouveau)?\s*solde|^solde (au|crediteur|debiteur|initial|final)|^total|^report|^sous[- ]total|^montant total|^page \d|^releve/;
  // ---------- Tableaux (CSV, Excel, OpenOffice) ----------
  const SORTIE_MOTS = /^(achat|retrait|frais|prlv|prelevement|paiement|cb |carte |commission|cotisation|virement (instantane )?emis|vir (inst )?emis)|\b(emis|prlv sepa)\b/;
  const ENTREE_MOTS = /(credit compte|acompte|vir(ement)?\s*(sepa\s*)?(recu|inst(antane)?\s*recu|de\b)|salaire|paie\b|remise|rembours|avoir|prime|caf\b|allocation|france travail|pole emploi|cpam|depot|versement|interets crediteurs)/;
  function lireTableau(lignes) {
    const rows = [], numeros = [];
    (lignes || []).forEach((r, n) => { const v = (r || []).map((c) => String(c == null ? '' : c).trim()); if (v.some((c) => c)) { rows.push(v); numeros.push(n + 1); } });
    // L'en-tête peut être précédé de lignes d'information (nom de la banque, numéro de compte…).
    let h = -1, col = {};
    for (let i = 0; i < Math.min(rows.length, 40) && h < 0; i++) {
      const t = rows[i].map(sa);
      const f = (re) => t.findIndex((x) => re.test(x));
      const c = { d: f(/^date|^jour|booking date|date (d )?operation|date de comptabilisation/), l: f(/libelle|description|intitule|^operation|^nature|detail|^label|wording|communication|beneficiaire|^objet/),
        m: f(/^montant|^amount|^somme|^valeur en euros/), de: f(/debit|^sortie|^depense/), cr: f(/credit|^entree|^recette/) };
      if (c.d >= 0 && (c.m >= 0 || c.de >= 0 || c.cr >= 0)) { h = i; col = c; }
    }
    if (h < 0) return { ok: false, raison: 'Je n’ai pas trouvé les colonnes date et montant (ou débit et crédit) dans ce tableau.' };
    if (col.l < 0) col.l = rows[h].findIndex((_, k) => ![col.d, col.m, col.de, col.cr].includes(k));
    const fin = M.iso(new Date());
    const operations = [], rejets = [];
    // Colonne « montant » signée : au moins un montant négatif → le signe fait foi pour toutes les lignes.
    const signee = col.m >= 0 && rows.slice(h + 1).some((v) => (lireMontant(v[col.m]) || 0) < 0);
    rows.slice(h + 1).forEach((v, i) => {
      if (v.some((c) => IGNORER.test(sa(c)))) return;  // lignes de total ou de solde
      const jour = lireDate(v[col.d], { aujourdhui: fin });
      let mt = null, sens = null, deduit = false;
      if (col.m >= 0 && v[col.m]) { mt = lireMontant(v[col.m]); if (mt !== null) sens = mt < 0 ? 'sortie' : 'entree'; }
      if (mt === null && col.de >= 0 && v[col.de]) { mt = lireMontant(v[col.de]); sens = 'sortie'; }
      if ((mt === null || mt === 0) && col.cr >= 0 && v[col.cr]) { mt = lireMontant(v[col.cr]); sens = 'entree'; }
      const libelle = (v[col.l] || '').replace(/\s+/g, ' ').slice(0, 120);
      if (!jour && !mt) return;  // ligne de total ou vide
      if (!jour || !mt) { rejets.push({ ligne: numeros[h + 1 + i], raison: !jour ? 'date illisible' : 'montant illisible' }); return; }
      // Une seule colonne « montant » toujours positive : le sens n'est pas certain.
      if (col.m >= 0 && col.de < 0 && col.cr < 0 && !signee && mt > 0) { deduit = true; sens = ENTREE_MOTS.test(sa(libelle)) ? 'entree' : 'sortie'; }
      operations.push({ jour, sens, montant: Math.abs(mt), libelle, sensDeduit: deduit });
    });
    return { ok: true, format: 'tableau', operations, rejets };
  }
  function decouperCSV(texte) {
    const lignes = String(texte || '').replace(/^\ufeff/, '').split(/\r?\n/);
    const echantillon = lignes.slice(0, 30).join('\n');
    const compte = (c) => (echantillon.match(new RegExp(c === '|' ? '\\|' : c, 'g')) || []).length;
    const sep = [';', '\t', ',', '|'].sort((a, b) => compte(b) - compte(a))[0];
    return lignes.map((l) => { const out = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; });
  }
  const lireCSV = (texte) => lireTableau(decouperCSV(texte));

  // ---------- OFX / QFX (export « Money » des banques) ----------
  function lireOFX(texte) {
    const t = String(texte || '');
    const blocs = t.split(/<STMTTRN>/i).slice(1);
    if (!blocs.length) return { ok: false, raison: 'Fichier OFX sans opération.' };
    const champ = (b, n) => { const m = b.match(new RegExp('<' + n + '>([^<\\r\\n]*)', 'i')); return m ? m[1].trim() : ''; };
    const operations = [], rejets = [];
    blocs.forEach((b, i) => {
      const jour = lireDate(champ(b, 'DTPOSTED').slice(0, 8)), mt = lireMontant(champ(b, 'TRNAMT').replace('.', ','));
      if (!jour || !mt) { rejets.push({ ligne: i + 1, raison: 'opération illisible' }); return; }
      const lib = [champ(b, 'NAME'), champ(b, 'MEMO')].filter(Boolean).join(' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').slice(0, 120);
      operations.push({ jour, sens: mt < 0 ? 'sortie' : 'entree', montant: Math.abs(mt), libelle: lib, sensDeduit: false });
    });
    return { ok: true, format: 'ofx', operations, rejets };
  }
  // ---------- QIF ----------
  function lireQIF(texte) {
    const operations = [], rejets = [];
    let cur = {}, n = 0;
    for (const l of String(texte || '').split(/\r?\n/)) {
      const k = l[0], v = l.slice(1).trim();
      if (k === 'D') cur.d = v; else if (k === 'T' || k === 'U') cur.t = v; else if (k === 'P') cur.p = v; else if (k === 'M') cur.m = v;
      else if (k === '^') {
        n++;
        const jour = lireDate(String(cur.d || '').replace(/'/g, '/')), mt = lireMontant(cur.t);
        if (jour && mt) operations.push({ jour, sens: mt < 0 ? 'sortie' : 'entree', montant: Math.abs(mt), libelle: [cur.p, cur.m].filter(Boolean).join(' ').slice(0, 120), sensDeduit: false });
        else if (cur.d || cur.t) rejets.push({ ligne: n, raison: 'opération illisible' });
        cur = {};
      }
    }
    return operations.length ? { ok: true, format: 'qif', operations, rejets } : { ok: false, raison: 'Fichier QIF sans opération.' };
  }

  // ---------- CAMT.053 (XML bancaire ISO 20022) ----------
  function lireCAMT(texte) {
    const t = String(texte || '');
    const entrees = t.split(/<(?:\w+:)?Ntry>/).slice(1);
    if (!entrees.length) return { ok: false, raison: 'Fichier XML sans opération reconnue.' };
    const val = (b, n) => { const m = b.match(new RegExp('<(?:\\w+:)?' + n + '(?:\\s[^>]*)?>([^<]*)<')); return m ? m[1].trim() : ''; };
    const operations = [], rejets = [];
    entrees.forEach((b, i) => {
      const bloc = b.split(/<\/(?:\w+:)?Ntry>/)[0];
      const date = (bloc.match(/<(?:\w+:)?BookgDt>\s*<(?:\w+:)?Dt(?:Tm)?>([^<]+)</) || bloc.match(/<(?:\w+:)?ValDt>\s*<(?:\w+:)?Dt(?:Tm)?>([^<]+)</) || [])[1];
      const jour = date ? lireDate(date.slice(0, 10)) : null, mt = lireMontant(val(bloc, 'Amt').replace('.', ','));
      if (!jour || !mt) { rejets.push({ ligne: i + 1, raison: 'opération illisible' }); return; }
      const lib = [val(bloc, 'Nm'), val(bloc, 'Ustrd'), val(bloc, 'AddtlNtryInf')].filter(Boolean).join(' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').slice(0, 120);
      operations.push({ jour, sens: val(bloc, 'CdtDbtInd') === 'DBIT' ? 'sortie' : 'entree', montant: Math.abs(mt), libelle: lib, sensDeduit: false });
    });
    return operations.length ? { ok: true, format: 'camt', operations, rejets } : { ok: false, raison: 'Fichier XML sans opération lisible.', rejets };
  }

  // ---------- Relevé en texte libre (PDF, photo, copier-coller) ----------
  // lignes : [{ texte, mots?: [{ t, x }] }] ; x = position horizontale du mot entre 0 et 1 (si connue).
  function lireReleve(lignes, aujourdhui, options = {}) {
    const ocr = !!options.ocr;
    const auj = aujourdhui || M.iso(new Date());
    const L = (lignes || []).map((l) => (typeof l === 'string' ? { texte: l } : l)).filter((l) => l && String(l.texte || '').trim());
    const tout = L.map((l) => l.texte).join('\n');
    // Période du relevé : « du 01/11/2026 au 30/11/2026 », sinon la dernière date complète vue, sinon un mois écrit en toutes lettres.
    const ctx = { aujourdhui: auj };
    const per = sa(tout).match(/du\s+(\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}).{0,12}?au\s+(\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4})/);
    if (per) { const f = lireDate(per[2], ctx); if (f) { ctx.fin = f; ctx.annee = +f.slice(0, 4); } }
    if (!ctx.annee) {
      const completes = (tout.match(/\b\d{1,2}[/.\-]\d{1,2}[/.\-](?:19|20)\d{2}\b/g) || []).map((x) => lireDate(x, ctx)).filter((d) => d && d <= auj).sort();
      const mm = sa(tout).match(/\b(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\s+((?:19|20)\d{2})\b/);
      if (completes.length) { ctx.fin = completes[completes.length - 1]; ctx.annee = +ctx.fin.slice(0, 4); }
      else if (mm) { ctx.annee = +mm[2]; ctx.fin = M.iso(new Date(ctx.annee, MOIS[mm[1]], 0)); }
    }
    if (ctx.fin && ctx.fin > auj) ctx.fin = auj;
    // Colonnes Débit / Crédit / Solde repérées dans un en-tête (positions connues seulement).
    let colonnes = null;
    for (const l of L) {
      if (!l.mots) continue;
      const tl = sa(l.texte);
      if (/debit/.test(tl) && /credit/.test(tl)) {
        const pos = (re) => { const w = l.mots.find((m) => re.test(sa(m.t))); return w ? w.x : null; };
        colonnes = { debit: pos(/debit/), credit: pos(/credit/), solde: pos(/^solde/) };
        break;
      }
    }
    const operations = [], rejets = [];
    // 1er passage : chaque ligne devient une opération, un morceau de libellé (« orphelin ») ou une coupure.
    const items = [];
    L.forEach((l, i) => {
      const y = typeof l.y === 'number' ? l.y : null;
      let mots = l.mots ? l.mots.map((m) => ({ t: String(m.t).trim(), x: m.x })).filter((m) => m.t) : String(l.texte).trim().split(/\s+/).map((t) => ({ t, x: null }));
      // « 1 234,56 » coupé en deux mots → un seul montant.
      for (let k = 0; k < mots.length - 1; k++) if (/^[-+]?\d{1,3}$/.test(mots[k].t) && /^\d{3}[.,]\d{2}(?:€)?[-]?$/.test(mots[k + 1].t)) { mots[k] = { t: mots[k].t + mots[k + 1].t, x: mots[k + 1].x }; mots.splice(k + 1, 1); }
      if (ocr) {
        // Lecture d'image : virgule perdue (« 115772 € » → 1 157,72) ou remplacée par une espace (« 100 00 € », « 18, 58 »).
        const n = mots.length;
        for (let k = Math.max(0, n - 4); k < mots.length - 1; k++) {
          const a = mots[k].t, b = mots[k + 1].t;
          if (/^[-+]?\d{1,3}[,.]?$/.test(a) && /^\d{2}(€)?$/.test(b) && (b.endsWith('€') || (mots[k + 2] && /^(€|eur)$/i.test(mots[k + 2].t)))) { mots[k] = { t: a.replace(/[,.]$/, '') + ',' + b, x: mots[k + 1].x }; mots.splice(k + 1, 1); }
        }
        for (let k = Math.max(0, mots.length - 2); k < mots.length; k++) {
          const a = mots[k].t, euro = a.endsWith('€') || (mots[k + 1] && /^(€|eur)$/i.test(mots[k + 1].t));
          if (euro && /^[-+]?\d{3,9}€?$/.test(a)) { const x = a.replace('€', ''); mots[k] = { t: x.slice(0, -2) + ',' + x.slice(-2), x: mots[k].x, devine: true }; }
        }
      }
      mots = mots.map((m) => (/^[-+]?\d[\d.,]*€$/.test(m.t) ? { ...m, t: m.t.slice(0, -1) } : m)).filter((m) => m.t !== '€' && !/^eur$/i.test(m.t));
      const tl = sa(l.texte);
      // En-tête de colonnes (répété à chaque page) : jamais collé à un libellé.
      if ((/debit/.test(tl) && /credit/.test(tl)) || (/\bdate\b/.test(tl) && /(libelle|montant|operation|debit|credit)/.test(tl))) { items.push({ type: 'coupure', y }); return; }
      // Date en tête (« 12/12 », « 12.12.26 », « 12 déc. »), éventuellement après un numéro de ligne (« 3 05/11/2026 »).
      let jour = null, d = 0;
      if (mots[0] && ressembleDate(mots[0].t)) { jour = lireDate(mots[0].t, ctx); d = 1; }
      else if (mots[1] && /^\d{1,2}$/.test(mots[0].t) && MOIS[sa(mots[1].t).replace(/\.$/, '')]) { jour = lireDate(mots[0].t + ' ' + sa(mots[1].t).replace(/\.$/, ''), ctx); d = 2; }
      else if (mots[1] && /^(n°?\s*)?\d{1,4}[.)]?$/i.test(mots[0].t) && ressembleDate(mots[1].t)) { jour = lireDate(mots[1].t, ctx); d = 2; }
      if (jour && mots[d] && ressembleDate(mots[d].t)) d++;  // date de valeur juste après
      // Montants en fin de ligne.
      const montants = [];
      let k = mots.length - 1;
      while (k >= d && RE_MONTANT.test(mots[k].t)) { montants.unshift(mots[k]); k--; }
      const libelle = mots.slice(d, k + 1).map((m) => m.t).join(' ').replace(/\s+/g, ' ').trim();
      if (!jour) {
        if (!montants.length && libelle && !IGNORER.test(sa(libelle))) items.push({ type: 'orphelin', texte: libelle, y });
        else items.push({ type: 'coupure', y });
        return;
      }
      if (IGNORER.test(sa(libelle))) { items.push({ type: 'coupure', y }); return; }
      if (!montants.length) { rejets.push({ ligne: i + 1, raison: 'montant illisible' }); items.push({ type: 'coupure', y }); return; }
      let choisi = montants[0], sens = null, deduit = true;
      if (colonnes && montants.every((m) => m.x !== null)) {
        const cands = montants.map((m) => {
          const dist = (c) => (colonnes[c] === null ? Infinity : Math.abs(m.x - colonnes[c]));
          const plusProche = ['debit', 'credit', 'solde'].reduce((a, c) => (dist(c) < dist(a) ? c : a), 'debit');
          return { m, col: plusProche };
        }).filter((c) => c.col !== 'solde');
        if (cands.length) { choisi = cands[0].m; sens = cands[0].col === 'debit' ? 'sortie' : 'entree'; deduit = false; }
      }
      const v = lireMontant(choisi.t);
      if (!v) { rejets.push({ ligne: i + 1, raison: 'montant illisible' }); items.push({ type: 'coupure', y }); return; }
      let signe = null;
      if (!sens) {
        if (/^-|-$|^\(/.test(choisi.t)) { sens = 'sortie'; deduit = false; signe = '-'; }
        else if (/^\+/.test(choisi.t)) { sens = 'entree'; deduit = false; signe = '+'; }
        else sens = SORTIE_MOTS.test(sa(libelle)) ? 'sortie' : ENTREE_MOTS.test(sa(libelle)) ? 'entree' : 'sortie';
      }
      if (montants.length > 1 && !colonnes) deduit = true;
      const op = { jour, sens, montant: Math.abs(v), libelle, sensDeduit: deduit, _signe: signe, _avant: [], _apres: [] };
      operations.push(op);
      items.push({ type: 'op', op, y });
    });
    // 2e passage : chaque morceau de libellé va à l'opération la plus proche. Sans positions (texte simple),
    // il complète l'opération précédente (deux lignes au plus), comme sur la plupart des relevés.
    const avecY = items.length && items.every((it) => it.y !== null);
    let pas = Infinity;
    if (avecY) {
      const ecarts = [];
      for (let k = 1; k < items.length; k++) { const e = items[k].y - items[k - 1].y; if (e > 0) ecarts.push(e); }
      ecarts.sort((a, b) => a - b);
      if (ecarts.length) pas = ecarts[Math.floor(ecarts.length / 2)];
    }
    items.forEach((it, k) => {
      if (it.type !== 'orphelin') return;
      let a = null, b = null;
      for (let j = k - 1; j >= 0; j--) { if (items[j].type === 'op') { a = items[j]; break; } if (items[j].type === 'coupure') break; }
      for (let j = k + 1; j < items.length; j++) { if (items[j].type === 'op') { b = items[j]; break; } if (items[j].type === 'coupure') break; }
      if (!avecY) { if (a && a.op._apres.length < 2) a.op._apres.push(it.texte); return; }
      const max = pas * 1.6;
      const da = a ? it.y - a.y : Infinity, db = b ? b.y - it.y : Infinity;
      if (db < da && db <= max && b.op._avant.length < 2) b.op._avant.push(it.texte);
      else if (da <= max && a.op._apres.length < 2) a.op._apres.push(it.texte);
    });
    // Relevé où seules les sorties portent un signe « - » : les montants sans signe sont des rentrées.
    // (Pas sur une photo : la lecture d'image perd souvent les « - ».)
    const signes = !colonnes && !ocr && operations.some((o) => o._signe === '-');
    for (const o of operations) {
      o.libelle = [o.libelle, ...o._avant, ...o._apres].join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (signes && !o._signe && o.sensDeduit && !SORTIE_MOTS.test(sa(o.libelle))) { o.sens = 'entree'; o.sensDeduit = false; }
      if (o.sensDeduit && SORTIE_MOTS.test(sa(o.libelle)) && !o._signe) o.sens = 'sortie';
      else if (o.sensDeduit && !o._signe && ENTREE_MOTS.test(sa(o.libelle)) && !SORTIE_MOTS.test(sa(o.libelle))) o.sens = 'entree';
      delete o._signe; delete o._avant; delete o._apres;
    }
    if (!operations.length) return { ok: false, raison: 'Je n’ai reconnu aucune opération (une date en début de ligne et un montant avec centimes en fin de ligne).', rejets };
    return { ok: true, format: 'releve', operations, rejets, periode: ctx.fin || null };
  }

  // ---------- Choix du lecteur selon le contenu ----------
  function lireTexteFichier(nom, texte, aujourdhui) {
    const n = sa(nom), t = String(texte || '');
    if (/\.(ofx|qfx)$/.test(n) || /<OFX>|<STMTTRN>/i.test(t.slice(0, 5000))) return lireOFX(t);
    if (/\.qif$/.test(n) || /^!Type:/m.test(t.slice(0, 200))) return lireQIF(t);
    if (/<(\w+:)?BkToCstmrStmt>|camt\.05[234]/.test(t.slice(0, 3000))) return lireCAMT(t);
    const csv = lireCSV(t);
    if (csv.ok && csv.operations.length) return csv;
    const libre = lireReleve(t.split(/\r?\n/), aujourdhui);
    return libre.ok ? libre : csv.ok ? csv : libre;
  }

  // Retire les opérations déjà enregistrées (même jour, sens, montant, libellé) et les doublons internes.
  function sansDoublons(operations, existants) {
    const cle = (o) => [o.jour, o.sens, o.montant, sa(o.libelle).replace(/\s+/g, ' ').trim()].join('|');
    const vu = new Set((existants || []).map(cle));
    const nouvelles = [];
    let doublons = 0;
    for (const o of operations || []) { const c = cle(o); if (vu.has(c)) { doublons++; continue; } vu.add(c); nouvelles.push(o); }
    return { nouvelles, doublons };
  }

  const API = { lireMontant, lireDate, lireTableau, lireCSV, lireOFX, lireQIF, lireCAMT, lireReleve, lireTexteFichier, sansDoublons, RE_MONTANT };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else racine.MCReleves = API;
})(typeof self !== 'undefined' ? self : this);
