// MONEY COACH — moteur de calcul déterministe.
// Règles : montants en CENTIMES entiers ; aucune valeur inventée (une donnée absente reste absente et est signalée) ;
// chaque résultat renvoie ses sources ou ses hypothèses. Aucune dépendance, aucun accès réseau, aucune donnée de paie.
(function (racine) {
  'use strict';

  // ---------- Outils ----------
  const entier = (x) => (Number.isFinite(x) ? Math.round(x) : NaN);
  function euros(c) {
    if (!Number.isFinite(c)) return '—';
    const s = c < 0 ? '-' : '';
    const a = Math.abs(Math.round(c));
    const e = Math.floor(a / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
    return s + e + ',' + String(a % 100).padStart(2, '0') + '\u00a0€';
  }
  // « 65 », « 65,5 », « 1 234,56 », « 1.234,56 », « 12.5 » → centimes. Refuse ce qui est ambigu ou absurde.
  function centimes(texte) {
    if (typeof texte === 'number') return Number.isFinite(texte) && texte >= 0 ? Math.round(texte * 100) : NaN;
    let t = String(texte || '').replace(/[\s\u00a0\u202f€]|euros?/gi, '');
    if (!/^\d[\d.,]*$/.test(t)) return NaN;
    if (/,/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    if ((t.match(/\./g) || []).length > 1) return NaN;
    const v = Number(t);
    return Number.isFinite(v) && v < 1e9 ? Math.round(v * 100) : NaN;
  }
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const date = (s) => { const [y, m, j] = String(s).split('-').map(Number); return new Date(y, m - 1, j); };
  const ajouterJours = (s, n) => { const d = date(s); d.setDate(d.getDate() + n); return iso(d); };
  const moisDe = (s) => String(s).slice(0, 7);
  const finDeMois = (y, m) => new Date(y, m, 0).getDate();

  // ---------- Récurrences ----------
  const PAR_AN = { hebdomadaire: 52, mensuel: 12, trimestriel: 4, annuel: 1 };
  // Équivalent mensuel exact au centime près (arrondi une seule fois).
  const mensuel = (r) => entier((r.montant * (PAR_AN[r.frequence || 'mensuel'] || 12)) / 12);

  // Dates d'échéance d'une récurrence dans [debut, fin] (inclus). Jour 31 → dernier jour du mois.
  // Trimestriel et annuel exigent une prochaine date connue : sinon on ne devine pas.
  function echeances(r, debut, fin) {
    const out = [];
    const f = r.frequence || 'mensuel';
    if (f === 'hebdomadaire') {
      if (!r.prochaine) return out;
      let d = r.prochaine;
      while (d < debut) d = ajouterJours(d, 7);
      for (; d <= fin; d = ajouterJours(d, 7)) out.push(d);
      return out;
    }
    const pas = { mensuel: 1, trimestriel: 3, annuel: 12 }[f];
    if (!pas) return out;
    let base;
    if (r.prochaine) base = date(r.prochaine);
    else if (f === 'mensuel' && r.jour) { const d = date(debut); base = new Date(d.getFullYear(), d.getMonth(), 1); }
    else return out;
    const jour = r.jour || base.getDate();
    let y = base.getFullYear(), m = base.getMonth() + 1;
    for (let k = 0; k < 1200; k++) {
      const d = iso(new Date(y, m - 1, Math.min(jour, finDeMois(y, m))));
      if (d > fin) break;
      if (d >= debut) out.push(d);
      m += pas; while (m > 12) { m -= 12; y++; }
    }
    return out;
  }

  // ---------- Catégories ----------
  // « courses.boucherie » appartient à « courses » : les règles (charges fixes, indispensables, plafonds) jouent sur le parent.
  const racineCat = (c) => String(c || 'autre').split('.')[0];
  const dansCat = (c, cible) => { c = String(c || 'autre'); return c === cible || c.startsWith(cible + '.'); };

  // Transfert entre deux comptes de la même personne : ni dépense, ni revenu (les frais, eux, sont une dépense : « banque »).
  const TRANSFERTS = ['epargne.transfert', 'autres_revenus.transfert'];
  const estTransfert = (x) => TRANSFERTS.includes(String((x && x.categorie) || ''));

  // ---------- Mois ----------
  function resumeMois(flux, mois) {
    const r = { mois, entrees: 0, sorties: 0, entreesEstimees: 0, sortiesPrevues: 0, parCategorie: {}, parRacine: {}, nb: 0, sources: [], transferts: { sortis: 0, entres: 0, nb: 0 } };
    for (const f of flux || []) {
      if (moisDe(f.jour) !== mois) continue;
      if (estTransfert(f)) {
        if (f.statut === 'estime' || f.statut === 'prevu') continue;
        r.transferts.nb++; r.transferts[f.sens === 'entree' ? 'entres' : 'sortis'] += f.montant; continue;
      }
      if (f.statut === 'estime') { if (f.sens === 'entree') r.entreesEstimees += f.montant; continue; }
      if (f.statut === 'prevu') { if (f.sens === 'sortie') r.sortiesPrevues += f.montant; continue; }
      r.nb++; r.sources.push(f.id);
      if (f.sens === 'entree') r.entrees += f.montant;
      else {
        r.sorties += f.montant; r.parCategorie[f.categorie || 'autre'] = (r.parCategorie[f.categorie || 'autre'] || 0) + f.montant;
        const p = racineCat(f.categorie); r.parRacine[p] = (r.parRacine[p] || 0) + f.montant;
      }
    }
    r.solde = r.entrees - r.sorties;  // seulement le RÉEL : une estimation n'est jamais un revenu encaissé
    return r;
  }

  function chargesMensuelles(recurrents) {
    const actifs = (recurrents || []).filter((r) => r.actif !== false && !estTransfert(r));
    const somme = (t) => actifs.filter((r) => t.includes(r.type)).reduce((s, r) => s + mensuel(r), 0);
    return {
      revenus: somme(['revenu']), revenusReguliers: actifs.filter((r) => r.type === 'revenu' && r.regulier !== false).reduce((s, r) => s + mensuel(r), 0),
      charges: somme(['charge']), abonnements: somme(['abonnement']), total: somme(['charge', 'abonnement']),
    };
  }

  // Une échéance régulière est « retrouvée » si une opération réelle du même sens, dans le même mois, a
  // un libellé qui la contient, ou le même montant ET la même catégorie (un montant seul peut être une coïncidence).
  function retrouvee(r, flux, mois) {
    const sens = r.type === 'revenu' ? 'entree' : 'sortie';
    const lib = String(r.libelle || '').toLowerCase().replace(/\s*\(.*\)\s*$/, '');
    return (flux || []).some((f) => f.statut !== 'estime' && f.statut !== 'prevu' && f.sens === sens && moisDe(f.jour) === mois &&
      ((f.montant === r.montant && (!r.categorie || racineCat(f.categorie) === racineCat(r.categorie))) || (lib.length >= 3 && String(f.libelle || '').toLowerCase().includes(lib))));
  }
  // Reste disponible du mois = argent réellement reçu − dépenses réelles − charges régulières pas encore enregistrées
  // (à venir, ou passées sans paiement retrouvé). Un revenu attendu n'est JAMAIS compté comme reçu.
  function resteDisponible(flux, recurrents, aujourdhui) {
    const mois = moisDe(aujourdhui);
    const m = resumeMois(flux, mois);
    const [y, mm] = mois.split('-').map(Number);
    const debut = mois + '-01', fin = iso(new Date(y, mm, 0));
    let aVenir = 0, nonSaisies = 0, revenusAVenir = 0, revenusNonConfirmes = 0; const detail = [];
    for (const r of recurrents || []) {
      if (r.actif === false || estTransfert(r)) continue;
      for (const d of echeances(r, debut, fin)) {
        const passe = d <= aujourdhui;
        if (passe && retrouvee(r, flux, mois)) continue;
        if (r.type === 'revenu') {
          if (passe) revenusNonConfirmes += r.montant; else revenusAVenir += r.montant;
          detail.push({ libelle: r.libelle, jour: d, montant: r.montant, entree: true, etat: passe ? 'attendu_non_confirme' : 'a_venir' });
        } else {
          if (passe) nonSaisies += r.montant; else aVenir += r.montant;
          detail.push({ libelle: r.libelle, jour: d, montant: r.montant, etat: passe ? 'passee_non_saisie' : 'a_venir' });
        }
      }
    }
    const reste = m.entrees - m.sorties - aVenir - nonSaisies;
    const hyp = ['Seules les opérations enregistrées comptent comme reçues ou payées.'];
    if (m.transferts.nb) hyp.push('Transferts entre vos comptes, non comptés : ' + euros(m.transferts.sortis) + ' envoyés, ' + euros(m.transferts.entres) + ' revenus. L’argent change de place, mais ce que vous dépensez depuis l’autre compte n’apparaît que si vous importez aussi son relevé.');
    if (nonSaisies) hyp.push(euros(nonSaisies) + ' de charges régulières dont la date est passée n’ont pas été retrouvées dans vos opérations : je les considère comme payées.');
    if (revenusNonConfirmes) hyp.push(euros(revenusNonConfirmes) + ' de revenus attendus ne sont pas encore enregistrés comme reçus : ils ne sont pas comptés.');
    if (revenusAVenir) hyp.push(euros(revenusAVenir) + ' de revenus sont attendus d’ici la fin du mois : non comptés tant qu’ils ne sont pas reçus.');
    return { mois, recu: m.entrees, depense: m.sorties, transferts: m.transferts, chargesAVenir: aVenir, chargesPasseesNonSaisies: nonSaisies, revenusAVenir, revenusNonConfirmes,
      reste, resteAvecRevenusAttendus: reste + revenusAVenir + revenusNonConfirmes, estimationsNonComptees: m.entreesEstimees, detail, hypotheses: hyp };
  }

  // Moyenne mensuelle des dépenses courantes (hors charges fixes) sur les derniers mois COMPLETS (3 au plus).
  const FIXES = ['logement', 'energie', 'telephone_internet', 'assurance', 'abonnements', 'credit', 'impots', 'banque'];
  const INDISPENSABLES = ['courses', 'sante', 'transport', 'enfants', 'animaux'];
  function moyennesMensuelles(flux, aujourdhui, nbMois = 3) {
    const mois = [];
    const [y, m] = moisDe(aujourdhui).split('-').map(Number);
    for (let k = 1; k <= nbMois; k++) { const d = new Date(y, m - 1 - k, 1); mois.push(iso(d).slice(0, 7)); }
    const avecDonnees = mois.filter((mm) => (flux || []).some((f) => moisDe(f.jour) === mm && f.statut !== 'prevu' && f.statut !== 'estime'));
    if (!avecDonnees.length) return { possible: false, raison: 'Aucun mois complet enregistré.' };
    // Dépenses EXCEPTIONNELLES (champ nature, migration mc-03) : elles comptent dans les totaux du mois
    // et dans le reste réel, mais PAS dans la moyenne des dépenses courantes — sinon une réparation à
    // 800 € gonflerait pour des mois le rythme hebdomadaire utilisé par la prévision. Sans le champ
    // (anciennes données), tout est compté comme avant : rien n'est deviné.
    const fluxCourantes = (flux || []).filter((f) => !(f.sens === 'sortie' && f.nature === 'exceptionnelle'));
    let courantes = 0, indispensables = 0, entrees = 0, exceptionnelles = 0;
    for (const mm of avecDonnees) {
      const r = resumeMois(flux, mm); entrees += r.entrees;
      const rc = resumeMois(fluxCourantes, mm);
      for (const [c, v] of Object.entries(rc.parRacine)) if (!FIXES.includes(c) && c !== 'epargne') courantes += v;
      for (const [c, v] of Object.entries(r.parRacine)) if (INDISPENSABLES.includes(c)) indispensables += v;
      exceptionnelles += (flux || []).filter((f) => moisDe(f.jour) === mm && f.sens === 'sortie' && f.nature === 'exceptionnelle' && f.statut !== 'prevu' && f.statut !== 'estime').reduce((s, f) => s + f.montant, 0);
    }
    const n = avecDonnees.length;
    return { possible: true, mois: avecDonnees, nbMois: n, courantes: entier(courantes / n), indispensablesVariables: entier(indispensables / n), entrees: entier(entrees / n),
      exceptionnelles: entier(exceptionnelles / n),
      fiabilite: n >= 3 ? 'bonne' : n === 2 ? 'moyenne' : 'faible' };
  }

  // ---------- Budgets ----------
  const BESOINS = ['logement', 'energie', 'courses', 'transport', 'sante', 'assurance', 'telephone_internet', 'credit', 'impots', 'enfants', 'animaux', 'banque'];
  const ENVIES = ['loisirs', 'restaurant', 'shopping', 'abonnements', 'voyages', 'cadeaux', 'habitudes', 'autre'];
  function budget503020(revenuMensuel, depensesParCategorie, epargneMensuelle) {
    if (!(revenuMensuel > 0)) return { possible: false, raison: 'Revenu mensuel inconnu : impossible de répartir.' };
    const cible = { besoins: entier(revenuMensuel * 0.5), envies: entier(revenuMensuel * 0.3), epargne: revenuMensuel - entier(revenuMensuel * 0.5) - entier(revenuMensuel * 0.3) };
    const reel = { besoins: 0, envies: 0, epargne: epargneMensuelle || 0 };
    for (const [c, v] of Object.entries(depensesParCategorie || {})) { const p = racineCat(c); if (BESOINS.includes(p)) reel.besoins += v; else if (p === 'epargne') reel.epargne += v; else reel.envies += v; }
    const ecart = { besoins: reel.besoins - cible.besoins, envies: reel.envies - cible.envies, epargne: reel.epargne - cible.epargne };
    const adaptation = reel.besoins > cible.besoins
      ? 'Vos dépenses indispensables dépassent la moitié du revenu : la règle 50/30/20 sert ici de repère, pas d’objectif immédiat.'
      : null;
    return { possible: true, cible, reel, ecart, adaptation };
  }
  function budgetBaseZero(revenuMensuel, enveloppes) {
    if (!(revenuMensuel > 0)) return { possible: false, raison: 'Revenu mensuel inconnu.' };
    const affecte = (enveloppes || []).reduce((s, e) => s + (e.plafond || 0), 0);
    return { possible: true, revenu: revenuMensuel, affecte, resteAAffecter: revenuMensuel - affecte, equilibre: revenuMensuel === affecte };
  }
  function suiviBudget(budgets, flux, mois) {
    const m = resumeMois(flux, mois);
    return (budgets || []).filter((b) => moisDe(b.mois) === mois).map((b) => {
      const depense = Object.entries(m.parCategorie).filter(([c]) => dansCat(c, b.categorie)).reduce((s, [, v]) => s + v, 0);
      return { categorie: b.categorie, plafond: b.plafond, depense, reste: b.plafond - depense, depasse: depense > b.plafond,
        pourcentage: b.plafond > 0 ? Math.round((depense * 100) / b.plafond) : null };
    });
  }

  // ---------- Prévisions ----------
  // Solde jour par jour à partir d'un solde CONNU. Sans solde de départ, pas de prévision (on ne l'invente pas).
  function prevision({ soldeDepart, dateSolde, jours = 45, recurrents = [], dettes = [], prevus = [], seuil = 0, courantesMensuelles = null, revenuNonCompte = null, notes = [] }) {
    if (!Number.isFinite(soldeDepart) || !dateSolde) return { possible: false, raison: 'Il me faut le solde actuel de votre compte et sa date.' };
    const fin = ajouterJours(dateSolde, jours);
    const mouvements = [];
    for (const r of recurrents) if (r.actif !== false) for (const d of echeances(r, ajouterJours(dateSolde, 1), fin))
      mouvements.push({ jour: d, montant: r.type === 'revenu' ? r.montant : -r.montant, libelle: r.libelle, sur: r.type === 'revenu' ? r.regulier !== false : true });
    const dettesSansDate = [];
    for (const t of dettes) {
      if (!t.mensualite) continue;
      if (!t.prochaine && !t.jour) { dettesSansDate.push(t.libelle); continue; }
      for (const d of echeances({ montant: t.mensualite, frequence: 'mensuel', prochaine: t.prochaine, jour: t.jour }, ajouterJours(dateSolde, 1), fin))
        mouvements.push({ jour: d, montant: -t.mensualite, libelle: t.libelle, sur: true });
    }
    // Dépenses courantes : moyenne réelle des derniers mois, répartie chaque semaine (hypothèse, pas une certitude).
    const parSemaine = courantesMensuelles > 0 ? entier((courantesMensuelles * 12) / 52) : 0;
    if (parSemaine) for (let d = ajouterJours(dateSolde, 7); d <= fin; d = ajouterJours(d, 7)) mouvements.push({ jour: d, montant: -parSemaine, libelle: 'Dépenses courantes (moyenne)', sur: false });
    const notesPrevus = [];
    for (const p of prevus) if (p.jour > dateSolde && p.jour <= fin) { mouvements.push({ jour: p.jour, montant: p.sens === 'entree' ? p.montant : -p.montant, libelle: p.libelle, sur: false }); if (p.note && !notesPrevus.includes(p.note)) notesPrevus.push(p.note); }
    mouvements.sort((a, b) => (a.jour < b.jour ? -1 : a.jour > b.jour ? 1 : a.montant - b.montant));
    let solde = soldeDepart, min = { solde, jour: dateSolde }, premierSousSeuil = null;
    const courbe = [{ jour: dateSolde, solde }];
    for (const mv of mouvements) {
      solde += mv.montant; courbe.push({ jour: mv.jour, solde, libelle: mv.libelle });
      if (solde < min.solde) min = { solde, jour: mv.jour };
      if (premierSousSeuil === null && solde < seuil) premierSousSeuil = mv.jour;
    }
    const total = mouvements.reduce((s, m) => s + Math.abs(m.montant), 0);
    const surs = mouvements.filter((m) => m.sur).reduce((s, m) => s + Math.abs(m.montant), 0);
    let fiabilite = !mouvements.length ? 'faible' : surs / total >= 0.9 ? 'bonne' : surs / total >= 0.6 ? 'moyenne' : 'faible';
    // Revenu connu mais non compté (ex. salaire estimé sans date de versement connue) : on ne l'invente pas
    // dans la courbe, mais on le signale partout où la prévision est lue, et la fiabilité ne peut pas être « bonne ».
    const rnc = revenuNonCompte && Number.isFinite(revenuNonCompte.montant) && revenuNonCompte.montant > 0
      ? { montant: revenuNonCompte.montant, libelle: revenuNonCompte.libelle || 'revenu estimé' } : null;
    if (rnc && fiabilite === 'bonne') fiabilite = 'moyenne';
    return { possible: true, du: dateSolde, au: fin, soldeFinal: solde, minimum: min, risqueDecouvert: premierSousSeuil !== null, premierSousSeuil,
      mouvements, courbe, fiabilite,
      revenuNonCompte: rnc,
      dettesSansDate,
      hypotheses: ['Solde de départ donné par vous le ' + dateSolde.split('-').reverse().join('/') + '.', 'Vos dépenses régulières et mensualités tombent aux dates indiquées.',
        parSemaine ? 'Dépenses courantes comptées à ' + euros(parSemaine) + ' par semaine (votre moyenne des derniers mois).' : 'Les dépenses courantes (courses, carburant…) ne sont pas comptées faute d’historique : le solde réel sera plus bas.']
        .concat(dettesSansDate.length ? ['Mensualités non comptées faute de date de prélèvement : ' + dettesSansDate.join(', ') + '.'] : [])
        .concat(notesPrevus)
        .concat(Array.isArray(notes) ? notes.filter((n) => typeof n === 'string' && n) : [])
        .concat(rnc ? ['Votre ' + rnc.libelle + ' (' + euros(rnc.montant) + ') n’est PAS compté dans cette prévision, faute de date de versement connue : s’il arrive dans la période, le solde réel sera plus haut d’autant, et un risque de découvert affiché peut disparaître.'] : []) };
  }

  // ---------- Dettes ----------
  // Remboursement à mensualité constante. Si la mensualité ne couvre pas les intérêts, on le dit.
  function amortissement(capital, tauxAnnuel, mensualite, maxMois = 600) {
    if (!(capital > 0)) return { possible: true, mois: 0, interets: 0, total: 0 };
    if (!(mensualite > 0)) return { possible: false, raison: 'Mensualité inconnue.' };
    if (tauxAnnuel === null || tauxAnnuel === undefined || !Number.isFinite(Number(tauxAnnuel))) return { possible: false, raison: 'Taux inconnu : je ne peux pas calculer les intérêts.' };
    const t = Number(tauxAnnuel) / 100 / 12;
    let reste = capital, mois = 0, interets = 0;
    const premierInteret = entier(reste * t);
    if (premierInteret >= mensualite) return { possible: false, raison: 'La mensualité ne couvre même pas les intérêts : la dette ne diminue pas.', interetsMensuels: premierInteret };
    while (reste > 0 && mois < maxMois) {
      const i = entier(reste * t); interets += i; reste = reste + i - mensualite; mois++;
    }
    const dernier = reste < 0 ? -reste : 0;
    return { possible: true, mois, interets, total: capital + interets, dernierePaiementReduitDe: dernier };
  }
  // Avalanche (taux le plus élevé d'abord) contre boule de neige (plus petit capital d'abord), même budget mensuel total.
  function strategiesDettes(dettes, budgetMensuel) {
    const valides = (dettes || []).filter((d) => d.capital > 0 && d.mensualite > 0 && Number.isFinite(Number(d.taux)));
    const manquantes = (dettes || []).filter((d) => !valides.includes(d)).map((d) => d.libelle);
    const minimum = valides.reduce((s, d) => s + d.mensualite, 0);
    if (!valides.length) return { possible: false, raison: 'Il me faut, pour chaque dette, le capital restant, le taux et la mensualité.', manquantes };
    if (!(budgetMensuel >= minimum)) return { possible: false, raison: 'Le budget mensuel est inférieur au total des mensualités minimales (' + euros(minimum) + ').', manquantes };
    const simuler = (ordre) => {
      const ds = valides.map((d) => ({ libelle: d.libelle, reste: d.capital, t: Number(d.taux) / 100 / 12, min: d.mensualite }));
      let mois = 0, interets = 0; const fini = {};
      while (ds.some((d) => d.reste > 0) && mois < 600) {
        mois++;
        for (const d of ds) if (d.reste > 0) { const i = entier(d.reste * d.t); d.reste += i; interets += i; }
        let dispo = budgetMensuel;
        for (const d of ds) if (d.reste > 0) { const p = Math.min(d.min, d.reste); d.reste -= p; dispo -= p; }
        for (const d of ordre(ds)) { if (dispo <= 0) break; if (d.reste > 0) { const p = Math.min(dispo, d.reste); d.reste -= p; dispo -= p; } }
        for (const d of ds) if (d.reste <= 0 && !fini[d.libelle]) fini[d.libelle] = mois;
      }
      return { mois, interets, ordreFin: Object.entries(fini).sort((a, b) => a[1] - b[1]).map(([l, m]) => ({ libelle: l, mois: m })) };
    };
    const avalanche = simuler((ds) => ds.filter((d) => d.reste > 0).sort((a, b) => b.t - a.t));
    const bouleDeNeige = simuler((ds) => ds.filter((d) => d.reste > 0).sort((a, b) => a.reste - b.reste));
    return { possible: true, budgetMensuel, minimum, avalanche, bouleDeNeige, economieAvalanche: bouleDeNeige.interets - avalanche.interets, manquantes,
      prudence: 'Avant de rembourser plus vite, vérifiez les frais de remboursement anticipé dans votre contrat.' };
  }
  function tauxEndettement(mensualites, revenusMensuels) {
    if (!(revenusMensuels > 0)) return { possible: false, raison: 'Revenus mensuels inconnus.' };
    const p = Math.round((mensualites * 1000) / revenusMensuels) / 10;
    return { possible: true, pourcentage: p, niveau: p >= 35 ? 'eleve' : p >= 25 ? 'a_surveiller' : 'raisonnable',
      repere: 'Repère courant des banques en France : 35 % des revenus, assurance comprise.' };
  }

  // ---------- Épargne et projets ----------
  function capaciteEpargne(revenusMensuels, chargesFixes, depensesVariablesMoyennes) {
    const manque = [];
    if (!(revenusMensuels > 0)) manque.push('revenus');
    if (!Number.isFinite(chargesFixes)) manque.push('charges fixes');
    if (!Number.isFinite(depensesVariablesMoyennes)) manque.push('dépenses courantes');
    if (manque.length) return { possible: false, manque };
    const c = revenusMensuels - chargesFixes - depensesVariablesMoyennes;
    return { possible: true, mensuelle: c, pourcentage: Math.round((c * 1000) / revenusMensuels) / 10 };
  }
  function moisEntre(a, b) { const x = date(a), y = date(b); return (y.getFullYear() - x.getFullYear()) * 12 + (y.getMonth() - x.getMonth()) - (y.getDate() < x.getDate() ? 1 : 0); }
  function planProjet({ cible, deja = 0, echeance, mensuel: versement, aujourdhui }) {
    const reste = Math.max(0, cible - deja);
    if (!reste) return { possible: true, atteint: true, reste: 0 };
    if (echeance) {
      const mois = moisEntre(aujourdhui, echeance);
      if (mois <= 0) return { possible: false, raison: 'La date est déjà passée ou trop proche.' };
      return { possible: true, reste, mois, parMois: Math.ceil(reste / mois) };
    }
    if (versement > 0) { const mois = Math.ceil(reste / versement); const d = date(aujourdhui); d.setMonth(d.getMonth() + mois); return { possible: true, reste, mois, dateEstimee: iso(d) }; }
    return { possible: false, raison: 'Il me faut une date ou un montant à mettre de côté chaque mois.' };
  }
  // Épargne de précaution : repère de 3 mois de dépenses indispensables (fourchette 3 à 6 souvent citée).
  function precaution(depensesIndispensablesMensuelles, epargneDisponible) {
    if (!(depensesIndispensablesMensuelles > 0)) return { possible: false, raison: 'Dépenses indispensables inconnues.' };
    const cible = depensesIndispensablesMensuelles * 3;
    return { possible: true, cible, actuel: epargneDisponible || 0, couvertureMois: Math.round(((epargneDisponible || 0) * 10) / depensesIndispensablesMensuelles) / 10 };
  }

  // ---------- Analyse ----------
  function anomalies(flux, aujourdhui) {
    const out = [];
    const sorties = (flux || []).filter((f) => f.sens === 'sortie' && f.statut !== 'prevu' && f.statut !== 'estime' && !estTransfert(f));
    const mois = moisDe(aujourdhui);
    // 1. Dépense nettement supérieure à l'habitude de sa catégorie (au moins 3 dépenses passées pour comparer).
    const parCat = {};
    for (const f of sorties) if (moisDe(f.jour) < mois || f.jour < ajouterJours(aujourdhui, -31)) (parCat[f.categorie] = parCat[f.categorie] || []).push(f.montant);
    for (const f of sorties.filter((x) => x.jour >= ajouterJours(aujourdhui, -31))) {
      const h = parCat[f.categorie] || [];
      if (h.length < 3) continue;
      const moy = h.reduce((s, v) => s + v, 0) / h.length;
      if (f.montant >= 2 * moy && f.montant - moy >= 2000) out.push({ type: 'inhabituelle', flux: f.id, libelle: f.libelle, montant: f.montant, habituel: entier(moy),
        message: 'Dépense « ' + (f.libelle || f.categorie) + ' » de ' + euros(f.montant) + ', alors que vous dépensez en moyenne ' + euros(entier(moy)) + ' dans cette catégorie.' });
    }
    // 2. Doublon probable : même montant, même libellé, à 3 jours au plus.
    const tri = [...sorties].sort((a, b) => (a.jour < b.jour ? -1 : 1));
    for (let i = 0; i < tri.length; i++) for (let j = i + 1; j < tri.length && tri[j].jour <= ajouterJours(tri[i].jour, 3); j++)
      if (tri[i].montant === tri[j].montant && (tri[i].libelle || '').toLowerCase() === (tri[j].libelle || '').toLowerCase() && tri[i].libelle)
        out.push({ type: 'doublon', flux: tri[j].id, libelle: tri[j].libelle, montant: tri[j].montant, message: 'Deux opérations identiques « ' + tri[j].libelle + ' » de ' + euros(tri[j].montant) + ' à quelques jours d’écart : prélèvement en double ?' });
    // 3. Frais bancaires.
    const frais = sorties.filter((f) => racineCat(f.categorie) === 'banque' && moisDe(f.jour) === mois).reduce((s, f) => s + f.montant, 0);
    if (frais > 0) out.push({ type: 'frais_bancaires', montant: frais, message: euros(frais) + ' de frais bancaires ce mois-ci. Certains peuvent être contestés ou évités.' });
    // 4. Frais payés pour déplacer son propre argent.
    const ft = fraisTransfert(flux, mois);
    if (ft > 0) out.push({ type: 'frais_transfert', montant: ft, message: euros(ft) + ' de frais ce mois-ci pour déplacer de l’argent entre vos comptes. Un virement bancaire (IBAN) est souvent moins cher qu’un rechargement par carte : vérifiez les tarifs de vos deux comptes.' });
    return out;
  }
  const fraisTransfert = (flux, mois) => (flux || []).filter((f) => f.sens === 'sortie' && f.categorie === 'banque.frais_transfert' && f.statut !== 'prevu' && f.statut !== 'estime' && moisDe(f.jour) === mois).reduce((s, f) => s + f.montant, 0);
  // Pistes d'économies : jamais « inutile » sans confirmation de la personne.
  const GROUPES = { streaming_video: /netflix|disney|prime ?video|canal|ocs|paramount|apple ?tv|max\b/i, musique: /spotify|deezer|apple ?music|youtube ?music|qobuz/i, stockage: /icloud|google ?one|dropbox|onedrive/i };
  // Règle de Willy (26/12/2026) : Money Coach ne propose JAMAIS de résilier Money Coach (ni un service
  // Will'nvest) pour économiser. Ses paiements sont traités comme un investissement dans son outil de
  // gestion ; résilier relève du seul libre arbitre de l'utilisateur, jamais d'un conseil du programme.
  const EST_MONEY_COACH = /money ?coach|willnvest|will'n ?vest/i;
  function pistesEconomies(recurrents, flux, aujourdhui) {
    const out = [];
    const abos = (recurrents || []).filter((r) => r.actif !== false && r.type === 'abonnement' && !EST_MONEY_COACH.test(r.libelle || ''));
    for (const [g, re] of Object.entries(GROUPES)) {
      const m = abos.filter((a) => re.test(a.libelle));
      if (m.length >= 2) out.push({ code: 'redondance_' + g, libelle: 'Plusieurs abonnements du même type : ' + m.map((a) => a.libelle).join(', '),
        montant_mensuel: Math.min(...m.map(mensuel)), statut: 'potentielle', aVerifier: 'Les utilisez-vous tous les deux ?' });
    }
    for (const a of abos.filter((x) => x.utilite === 'inutile')) out.push({ code: 'inutile_' + a.id, libelle: 'Résilier « ' + a.libelle + ' » (vous l’avez indiqué comme inutile)', montant_mensuel: mensuel(a), statut: 'potentielle', recurrent_id: a.id });
    for (const a of abos.filter((x) => x.utilite === 'inconnue' || x.utilite === 'a_verifier')) out.push({ code: 'verifier_' + a.id, libelle: 'Vérifier si « ' + a.libelle + ' » vous sert encore', montant_mensuel: mensuel(a), statut: 'potentielle', recurrent_id: a.id, aVerifier: 'Quand l’avez-vous utilisé pour la dernière fois ?' });
    const an = ajouterJours(aujourdhui, -365);
    const frais = (flux || []).filter((f) => f.sens === 'sortie' && racineCat(f.categorie) === 'banque' && f.jour >= an).reduce((s, f) => s + f.montant, 0);
    if (frais >= 2400) out.push({ code: 'frais_bancaires', libelle: euros(frais) + ' de frais bancaires sur un an : comparer avec une offre de banque moins chère', montant_mensuel: entier(frais / 12), statut: 'potentielle', aVerifier: 'Quels services utilisez-vous vraiment ?' });
    // Dépenses « plaisir » fréquentes : gain SI la personne réduisait de moitié (hypothèse affichée, jamais un fait).
    const moy = moyennesParCategorie(flux, aujourdhui);
    for (const [cat, lib] of POSTES_REDUCTIBLES) {
      const v = Object.entries(moy.parCategorie).filter(([c]) => dansCat(c, cat)).reduce((s, [, x]) => s + x, 0);
      if (v >= 2000) out.push({ code: 'reduire_' + cat, libelle: lib + ' : ' + euros(v) + ' par mois en moyenne. Réduire de moitié', montant_mensuel: entier(v / 2), statut: 'potentielle',
        aVerifier: 'Calcul : moitié de votre moyenne des ' + moy.nbMois + ' derniers mois. À vous de juger si c’est réaliste.' });
    }
    // Contrats à comparer : le gain n'est pas connu tant qu'une offre n'a pas été relevée (comparateur).
    for (const r of (recurrents || []).filter((x) => x.actif !== false && x.type !== 'revenu' && CONTRATS.includes(racineCat(x.categorie)) && mensuel(x) >= 1000))
      out.push({ code: 'comparer_' + (r.id || r.libelle), libelle: 'Comparer votre contrat « ' + r.libelle + ' » (' + euros(mensuel(r)) + ' par mois) avec d’autres offres', montant_mensuel: 0, statut: 'potentielle', recurrent_id: r.id,
        aVerifier: 'Gain inconnu : relevez une offre concurrente dans « Comparer des offres » ci-dessous.' });
    return out;
  }
  const POSTES_REDUCTIBLES = [['restaurant.livraison', 'Livraison de repas'], ['restaurant.fast_food', 'Restauration rapide'], ['restaurant.cafe_bar', 'Cafés et bars'],
    ['habitudes.tabac', 'Tabac'], ['habitudes.jeux_argent', 'Jeux d’argent'], ['habitudes.alcool', 'Alcool'], ['shopping.en_ligne', 'Achats en ligne'], ['transport.taxi', 'Taxis et VTC']];
  const CONTRATS = ['energie', 'assurance', 'telephone_internet', 'banque'];
  // Moyenne mensuelle par catégorie détaillée sur les derniers mois complets (3 au plus).
  function moyennesParCategorie(flux, aujourdhui, nbMois = 3) {
    const [y, m] = moisDe(aujourdhui).split('-').map(Number);
    const mois = [];
    for (let k = 1; k <= nbMois; k++) mois.push(iso(new Date(y, m - 1 - k, 1)).slice(0, 7));
    const avec = mois.filter((mm) => (flux || []).some((f) => moisDe(f.jour) === mm && f.statut !== 'prevu' && f.statut !== 'estime'));
    const parCategorie = {};
    for (const mm of avec) for (const [c, v] of Object.entries(resumeMois(flux, mm).parCategorie)) parCategorie[c] = (parCategorie[c] || 0) + v;
    for (const c of Object.keys(parCategorie)) parCategorie[c] = entier(parCategorie[c] / (avec.length || 1));
    return { nbMois: avec.length, parCategorie };
  }
  // Trois niveaux distincts, jamais mélangés.
  function bilanEconomies(economies) {
    const t = { potentielle: 0, acceptee: 0, realisee: 0 };
    for (const e of economies || []) if (t[e.statut] !== undefined) t[e.statut] += e.montant_mensuel;
    return { potentielles: t.potentielle, acceptees: t.acceptee, realisees: t.realisee, realiseesParAn: t.realisee * 12 };
  }

  // ---------- Comparateur ----------
  // Coût total sur une durée, à partir d'offres SAISIES et sourcées. Aucune offre n'est inventée.
  function comparerOffres(offres, dureeMois) {
    const res = (offres || []).map((o) => {
      if (!(o.prixMensuel >= 0)) return { nom: o.nom, possible: false, raison: 'Prix mensuel manquant' };
      const promo = Math.min(o.promoMois || 0, dureeMois);
      const total = (o.fraisInitiaux || 0) + promo * (o.prixPromo ?? o.prixMensuel) + (dureeMois - promo) * o.prixMensuel + (o.fraisResiliation || 0);
      return { nom: o.nom, possible: true, total, moyenneMensuelle: entier(total / dureeMois), engagementMois: o.engagementMois || 0,
        source: o.source || null, verifieLe: o.verifieLe || null, nonVerifiee: !o.source || !o.verifieLe };
    });
    const ok = res.filter((r) => r.possible).sort((a, b) => a.total - b.total);
    return { dureeMois, offres: res, moinsChere: ok[0] || null, avertissement: 'Comparaison sur les prix que vous avez saisis. Vérifiez chaque offre sur le site du fournisseur avant de décider.' };
  }

  // ---------- Indicateur de santé (explicable, jamais un score unique opaque) ----------
  function sante({ revenusMensuels, chargesFixes, depensesVariables, mensualitesDettes, epargneDisponible, depensesIndispensables }) {
    const dims = [];
    const ajoute = (code, nom, note, explication) => dims.push({ code, nom, note, niveau: note === null ? 'non_evalue' : note >= 70 ? 'solide' : note >= 40 ? 'fragile' : 'a_renforcer', explication });
    const r = revenusMensuels > 0 ? revenusMensuels : null;
    if (r && Number.isFinite(chargesFixes) && Number.isFinite(depensesVariables)) {
      const solde = r - chargesFixes - depensesVariables;
      ajoute('equilibre', 'Équilibre du budget', solde >= 0.1 * r ? 100 : solde >= 0 ? 60 : solde >= -0.1 * r ? 30 : 0,
        solde >= 0 ? 'Il reste ' + euros(solde) + ' par mois après vos dépenses.' : 'Vos dépenses dépassent vos revenus de ' + euros(-solde) + ' par mois.');
    } else ajoute('equilibre', 'Équilibre du budget', null, 'Il me manque vos revenus, charges ou dépenses courantes.');
    if (r && Number.isFinite(chargesFixes)) {
      const p = chargesFixes / r;
      ajoute('charges', 'Poids des charges fixes', p <= 0.5 ? 100 : p <= 0.65 ? 60 : p <= 0.8 ? 30 : 0, 'Vos charges fixes prennent ' + Math.round(p * 100) + ' % de vos revenus.');
    } else ajoute('charges', 'Poids des charges fixes', null, 'Il me manque vos revenus ou vos charges fixes.');
    if (r && Number.isFinite(chargesFixes) && Number.isFinite(depensesVariables)) {
      const c = (r - chargesFixes - depensesVariables) / r;
      ajoute('epargne', 'Capacité d’épargne', c >= 0.15 ? 100 : c >= 0.05 ? 60 : c > 0 ? 30 : 0, c > 0 ? 'Vous pourriez mettre de côté environ ' + Math.round(c * 100) + ' % de vos revenus.' : 'Pas de marge pour épargner en ce moment.');
    } else ajoute('epargne', 'Capacité d’épargne', null, 'Il me manque des informations pour l’estimer.');
    if (r && Number.isFinite(mensualitesDettes)) {
      const p = mensualitesDettes / r;
      ajoute('dettes', 'Endettement', p === 0 ? 100 : p < 0.25 ? 80 : p < 0.35 ? 50 : 10, p === 0 ? 'Aucun crédit en cours enregistré.' : 'Vos crédits prennent ' + Math.round(p * 100) + ' % de vos revenus (repère : 35 %).');
    } else ajoute('dettes', 'Endettement', null, 'Il me manque vos revenus ou vos crédits.');
    if (depensesIndispensables > 0 && Number.isFinite(epargneDisponible)) {
      const m = epargneDisponible / depensesIndispensables;
      ajoute('securite', 'Coussin de sécurité', m >= 3 ? 100 : m >= 1 ? 60 : m > 0 ? 30 : 0, 'Votre épargne disponible couvre ' + (Math.round(m * 10) / 10).toString().replace('.', ',') + ' mois de dépenses indispensables (repère : 3 mois).');
    } else ajoute('securite', 'Coussin de sécurité', null, 'Il me manque votre épargne disponible ou vos dépenses indispensables.');
    const evalues = dims.filter((d) => d.note !== null);
    return { dimensions: dims, evaluees: evalues.length, synthese: evalues.length >= 3 ? Math.round(evalues.reduce((s, d) => s + d.note, 0) / evalues.length) : null,
      message: evalues.length >= 3 ? 'Repère établi sur ' + evalues.length + ' points sur 5. Ce n’est pas une note sur vous, mais sur la situation actuelle.' : 'Pas assez d’informations pour un repère global : complétez les points manquants.' };
  }

  // ---------- Import de relevé (fichier CSV lu sur l'appareil, jamais envoyé tel quel) ----------
  function importerCSV(texte) {
    const lignes = String(texte || '').replace(/^\ufeff/, '').split(/\r?\n/).filter((l) => l.trim());
    if (lignes.length < 2) return { ok: false, raison: 'Fichier vide ou sans en-tête.' };
    const sep = (lignes[0].match(/;/g) || []).length >= (lignes[0].match(/,/g) || []).length ? ';' : ',';
    const decoupe = (l) => { const out = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.map((x) => x.trim()); };
    const tete = decoupe(lignes[0]).map((h) => h.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    const col = (re) => tete.findIndex((h) => re.test(h));
    const cD = col(/^date/), cL = col(/libelle|description|intitule|operation/), cM = col(/^montant|^amount/), cDe = col(/debit/), cCr = col(/credit/);
    if (cD < 0 || cL < 0 || (cM < 0 && cDe < 0 && cCr < 0)) return { ok: false, raison: 'Colonnes attendues : date, libellé, montant (ou débit et crédit).' };
    const lu = [], rejets = [];
    lignes.slice(1).forEach((l, i) => {
      const v = decoupe(l);
      const dm = (v[cD] || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/) || (v[cD] || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const jour = dm ? (dm[1].length === 4 ? dm[1] + '-' + dm[2] + '-' + dm[3] : dm[3] + '-' + dm[2] + '-' + dm[1]) : null;
      let m = NaN, sens = null;
      if (cM >= 0 && v[cM]) { const t = v[cM].replace(/\s/g, ''); const neg = /^-/.test(t); m = centimes(t.replace(/^[-+]/, '')); sens = neg ? 'sortie' : 'entree'; }
      else if (cDe >= 0 && v[cDe]) { m = centimes(v[cDe].replace(/^-/, '')); sens = 'sortie'; }
      else if (cCr >= 0 && v[cCr]) { m = centimes(v[cCr]); sens = 'entree'; }
      if (!jour || !(m > 0)) { rejets.push({ ligne: i + 2, raison: !jour ? 'date illisible' : 'montant illisible' }); return; }
      lu.push({ jour, sens, montant: m, libelle: (v[cL] || '').slice(0, 120), source: 'import', statut: 'reel' });
    });
    return { ok: true, operations: lu, rejets };
  }

  const API = { euros, centimes, iso, ajouterJours, moisDe, mensuel, echeances, resumeMois, chargesMensuelles, resteDisponible, retrouvee, moyennesMensuelles, FIXES, BESOINS, ENVIES,
    budget503020, budgetBaseZero, suiviBudget, prevision, amortissement, strategiesDettes, tauxEndettement, capaciteEpargne, planProjet, precaution,
    anomalies, pistesEconomies, bilanEconomies, comparerOffres, sante, importerCSV, racineCat, dansCat, moyennesParCategorie, INDISPENSABLES };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else racine.MCMoteur = API;
})(typeof self !== 'undefined' ? self : this);
