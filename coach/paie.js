// MONEY COACH — lien avec MES HEURES : heures pointées, planning à venir et salaire estimé de l'utilisateur.
// Lecture seule : rien n'est jamais modifié dans les données de MES HEURES. Le calcul utilise le même moteur de paie
// que l'application (src/engine.js), donc les mêmes chiffres que ceux affichés dans MES HEURES.
(function (racine) {
  'use strict';
  const pad = (n) => String(n).padStart(2, '0');
  const NOMS_MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

  function decaler(y, m, n) { const t = y * 12 + (m - 1) + n; return { y: Math.floor(t / 12), m: (t % 12) + 1 }; }

  // RÉGLAGES DE BASE des versements — posés par Willy le 26/12/2026, règle nationale de l'intérim en
  // France (appliquée ici aux intérimaires Vernazza, seuls utilisateurs de Mes Heures). Le moteur ne
  // devine rien : toute date de versement vient de ces réglages ou d'une donnée réelle, jamais d'ailleurs.
  //  - Salaire : le mois travaillé est payé entre le 11 et le 13 du mois SUIVANT (ex. janvier → 11-13 février).
  //  - Acompte : versé 24 à 48 h après que l'agence a reçu et validé la demande ; il est ensuite DÉDUIT
  //    de la paie du mois (le versement du 11-13 n'est que le solde).
  //  - Date prudente : tant que le jour exact dans la fourchette est inconnu, on compte le jour de FIN (13).
  const REGLAGES_VERSEMENT = Object.freeze({
    salaire: Object.freeze({ jourDebut: 11, jourFin: 13, moisSuivant: 1 }),
    acompte: Object.freeze({ delaiMinHeures: 24, delaiMaxHeures: 48 }),
    datePrudente: 'fin_de_fourchette',
  });
  const netDe = (p) => (p && p.detail && p.detail.lignes ? p.detail.netAPayerCents : p ? p.netAfterTaxCents : null);
  const dureeMin = (s) => {
    const [h1, m1] = String(s.start || '').split(':').map(Number), [h2, m2] = String(s.end || '').split(':').map(Number);
    if (![h1, m1, h2, m2].every(Number.isFinite)) return null;
    let d = h2 * 60 + m2 - (h1 * 60 + m1); if (d <= 0) d += 1440;
    const hm = (x) => { const [h, m] = String(x || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null; };
    const pauses = (s.breaks || []).filter((b) => !b.paid).reduce((t, b) => {
      if (Number.isFinite(b.durationMin)) return t + b.durationMin;
      const a = hm(b.start), z = hm(b.end); return a !== null && z !== null ? t + ((z - a + 1440) % 1440) : t;
    }, 0);
    return Math.max(0, d - pauses);
  };

  /**
   * etat : données de MES HEURES ({ shifts, params, slips, … }) ; E : moteur de paie (computeMonth) ;
   * aujourdhui : 'AAAA-MM-JJ' ; options : { detail } (même réglage que l'application).
   * Renvoie null si aucune donnée exploitable.
   */
  function analyser(etat, E, aujourdhui, options = {}) {
    if (!etat || !Array.isArray(etat.shifts) || !Array.isArray(etat.params) || !etat.params.length || !E || typeof E.computeMonth !== 'function') return null;
    const shifts = etat.shifts.filter((s) => s && /^\d{4}-\d{2}-\d{2}$/.test(s.date));
    const y0 = +aujourdhui.slice(0, 4), m0 = +aujourdhui.slice(5, 7);
    const mois = [];
    for (let n = -3; n <= 1; n++) {
      const { y, m } = decaler(y0, m0, n);
      const cle = y + '-' + pad(m);
      const dansMois = shifts.filter((s) => s.date.startsWith(cle));
      let calc = null;
      // L'acompte déjà reçu saisi dans Mes Heures (etat.adjust) est transmis au moteur : le net retenu
      // est alors le net À PAYER (salaire moins acompte), c'est-à-dire le vrai solde versé le mois suivant.
      try { calc = E.computeMonth(shifts, etat.params, y, m, { detail: !!options.detail, adjust: (etat.adjust && etat.adjust[cle]) || null }); } catch (e) { calc = null; }
      const heures = calc ? Math.round((calc.totals.paidMin / 60) * 100) / 100 : 0;
      const bulletin = etat.slips && Number.isFinite(etat.slips[y + '-' + m]) ? etat.slips[y + '-' + m] : null;
      const faits = dansMois.filter((s) => s.date <= aujourdhui), prevus = dansMois.filter((s) => s.date > aujourdhui);
      mois.push({
        cle, y, m, nom: NOMS_MOIS[m - 1] + ' ' + y, decalage: n,
        heures, jours: calc ? calc.totals.workedDays : 0,
        brut: calc ? calc.pay.grossCents : null, net: calc ? netDe(calc.pay) : null,
        // Acompte déjà déduit du net à payer (connu seulement si le moteur détaillé l'a calculé, sinon null = inconnu, pas zéro).
        acompte: calc && calc.pay && calc.pay.detail ? (calc.pay.detail.acompteCents || 0) : null,
        bulletin,                         // net réel saisi depuis la fiche de paie, s'il existe
        joursFaits: faits.length, joursPrevus: prevus.length,
        heuresPrevues: Math.round(prevus.reduce((t, s) => t + (dureeMin(s) || 0), 0) / 6) / 10,
        complet: n < 0, vide: !dansMois.length,
      });
    }
    const passes = mois.filter((x) => x.complet && !x.vide);
    const netRetenu = (x) => (x.bulletin !== null ? x.bulletin : x.net);
    const moyenneNet = passes.length ? Math.round(passes.reduce((t, x) => t + (netRetenu(x) || 0), 0) / passes.length) : null;
    const moyenneHeures = passes.length ? Math.round((passes.reduce((t, x) => t + x.heures, 0) / passes.length) * 10) / 10 : null;
    const heuresTot = passes.reduce((t, x) => t + x.heures, 0);
    const netHoraire = heuresTot > 0 ? Math.round(passes.reduce((t, x) => t + (netRetenu(x) || 0), 0) / heuresTot) : null;
    const courant = mois.find((x) => x.decalage === 0), suivant = mois.find((x) => x.decalage === 1);
    const prochains = shifts.filter((s) => s.date >= aujourdhui).sort((a, b) => (a.date + a.start < b.date + b.start ? -1 : 1)).slice(0, 10)
      .map((s) => ({ date: s.date, debut: s.start, fin: s.end, minutes: dureeMin(s) }));
    const dernier = shifts.filter((s) => s.date <= aujourdhui).map((s) => s.date).sort().pop() || null;
    // Écart entre fiches de paie saisies et estimation : indique la fiabilité de l'estimation.
    const comparables = mois.filter((x) => x.bulletin !== null && x.net);
    const ecartBulletins = comparables.length ? Math.round(comparables.reduce((t, x) => t + (x.bulletin - x.net), 0) / comparables.length) : null;
    const variabilite = passes.length >= 2 ? (() => { const v = passes.map(netRetenu).filter(Number.isFinite); return v.length >= 2 ? Math.max(...v) - Math.min(...v) : null; })() : null;
    // Versements de salaire attendus, calculés UNIQUEMENT depuis REGLAGES_VERSEMENT : fourchette
    // [jourDebut, jourFin] du mois suivant le mois travaillé ; montant = net retenu (fiche si saisie,
    // sinon estimation), qui est un net À PAYER quand un acompte saisi dans Mes Heures a été déduit.
    const versements = mois.filter((x) => !x.vide && (netRetenu(x) || 0) > 0).map((x) => {
      const s = decaler(x.y, x.m, REGLAGES_VERSEMENT.salaire.moisSuivant), mm = pad(s.m);
      return { mois: x.cle, nomMois: x.nom, du: s.y + '-' + mm + '-' + pad(REGLAGES_VERSEMENT.salaire.jourDebut), au: s.y + '-' + mm + '-' + pad(REGLAGES_VERSEMENT.salaire.jourFin), montant: netRetenu(x), acompte: x.acompte, estime: x.bulletin === null };
    });
    return {
      mois, courant, suivant, moyenneNet, moyenneHeures, netHoraire, prochains, dernierJour: dernier,
      ecartBulletins, variabilite, versements, reglesVersement: REGLAGES_VERSEMENT, interim: !!etat.interim, agence: etat.agency || null,
      aDesDonnees: shifts.length > 0,
    };
  }

  /** Heures à travailler pour gagner un montant net (en centimes), d'après le net horaire moyen. */
  function heuresPour(montantCents, a) {
    if (!a || !a.netHoraire) return null;
    return Math.ceil((montantCents / a.netHoraire) * 10) / 10;
  }

  const API = { analyser, heuresPour, NOMS_MOIS, REGLAGES_VERSEMENT };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else racine.MCPaie = API;
})(typeof self !== 'undefined' ? self : this);
