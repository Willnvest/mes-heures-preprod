// MONEY COACH — le rapport de données lisible (remplace l'ancien export en JSON brut, illisible).
// Fonction pure : (données de mc_exporter, aides d'affichage) → une page HTML complète, en français,
// avec des montants en euros et des dates en toutes lettres. Ouvrable dans n'importe quel navigateur,
// imprimable proprement. Aucune donnée technique (identifiants, horodatages internes) n'y apparaît.
(function () {
  const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const TYPES = { revenu: 'Revenu', charge: 'Charge', abonnement: 'Abonnement' };
  const FREQ = { mensuel: 'Tous les mois', hebdomadaire: 'Toutes les semaines', trimestriel: 'Tous les trimestres', annuel: 'Tous les ans' };
  const STATUTS_ECO = { potentielle: 'Repérée', acceptee: 'En cours', realisee: 'Réalisée', refusee: 'Écartée' };

  function rapportDonnees(d, a) {
    const E = a.E, esc = a.esc, nomCat = a.nomCat;
    const dateL = (iso) => { if (!iso) return ''; const [y, m, j] = String(iso).slice(0, 10).split('-').map(Number); return j + ' ' + MOIS[m - 1] + ' ' + y; };
    const moisL = (iso) => { const [y, m] = String(iso).slice(0, 10).split('-').map(Number); return MOIS[m - 1] + ' ' + y; };
    const lignes = (arr) => (Array.isArray(arr) ? arr : []);
    const table = (entetes, rangees) => rangees.length
      ? '<table><thead><tr>' + entetes.map((x) => '<th>' + x + '</th>').join('') + '</tr></thead><tbody>'
        + rangees.map((r) => '<tr>' + r.map((c, i) => '<td' + (i > 1 ? ' class="n"' : '') + '>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table>'
      : '<p class="vide">Rien à afficher pour le moment.</p>';
    const ex = (x) => (x.essai ? ' <span class="ex">(exemple)</span>' : '');
    let h = '';

    // Ce que le coach sait de la personne : rendu en phrases, jamais en code.
    const memo = lignes(d.memoire);
    const savoir = [];
    for (const m of memo) {
      const v = m.valeur || {};
      if (m.cle === 'compte.solde' && Number.isFinite(v.montant)) savoir.push('Solde de mon compte : <b>' + E(v.montant) + '</b>' + (v.date ? ' au ' + dateL(v.date) : ''));
      else if (m.cle === 'epargne.disponible' && Number.isFinite(v.montant)) savoir.push('Épargne disponible : <b>' + E(v.montant) + '</b>');
      else if (m.cle === 'ia.consentement') savoir.push('Réponses par intelligence artificielle : <b>' + (v.oui ? 'acceptées' : 'refusées') + '</b>' + (v.date ? ' le ' + dateL(v.date) : ''));
      else savoir.push(esc(m.cle.replace(/\./g, ' ')) + ' : ' + esc(typeof v === 'object' ? Object.entries(v).map(([k, x]) => k + ' : ' + x).join(', ') : String(v)));
    }
    if (savoir.length) h += '<h2>Ce que Money Coach sait de moi</h2><ul>' + savoir.map((x) => '<li>' + x + '</li>').join('') + '</ul>';

    // Revenus et charges réguliers.
    const rec = lignes(d.recurrents).filter((x) => x.actif !== false);
    const totRev = rec.filter((x) => x.type === 'revenu' && x.frequence === 'mensuel').reduce((s, x) => s + x.montant, 0);
    const totCh = rec.filter((x) => x.type !== 'revenu' && x.frequence === 'mensuel').reduce((s, x) => s + x.montant, 0);
    if (rec.length) h += '<h2>Mes revenus et charges réguliers</h2>'
      + (totRev || totCh ? '<p class="resume">Revenus mensuels réguliers : <b>' + E(totRev) + '</b> — charges mensuelles régulières : <b>' + E(totCh) + '</b>.</p>' : '')
      + table(['Libellé', 'Type', 'Montant', 'Fréquence', 'Jour'], rec.map((x) => [esc(x.libelle) + ex(x), TYPES[x.type] || esc(x.type), E(x.montant), FREQ[x.frequence] || esc(x.frequence), x.jour ? 'Le ' + x.jour : '—']));

    // Opérations.
    const flux = lignes(d.flux).slice().sort((p, q) => String(q.jour).localeCompare(String(p.jour)));
    if (flux.length) {
      const te = flux.filter((x) => x.sens === 'entree').reduce((s, x) => s + x.montant, 0);
      const ts = flux.filter((x) => x.sens === 'sortie').reduce((s, x) => s + x.montant, 0);
      h += '<h2>Mes opérations</h2><p class="resume">' + flux.length + ' opération' + (flux.length > 1 ? 's' : '') + ' enregistrée' + (flux.length > 1 ? 's' : '')
        + ' : entrées <b>' + E(te) + '</b>, sorties <b>' + E(ts) + '</b>.</p>'
        + table(['Date', 'Libellé', 'Catégorie', 'Entrée', 'Sortie'], flux.map((x) => [dateL(x.jour), esc(x.libelle || nomCat(x.categorie)) + ex(x) + (x.statut === 'estime' ? ' <span class="ex">(estimée)</span>' : x.statut === 'prevu' ? ' <span class="ex">(prévue)</span>' : ''), esc(nomCat(x.categorie)), x.sens === 'entree' ? E(x.montant) : '', x.sens === 'sortie' ? E(x.montant) : '']));
    }

    // Budgets du mois le plus récent.
    const bud = lignes(d.budgets);
    if (bud.length) {
      const dernier = bud.map((x) => x.mois).sort().pop();
      const duMois = bud.filter((x) => x.mois === dernier);
      h += '<h2>Mes budgets de ' + moisL(dernier) + '</h2>'
        + table(['Catégorie', 'Plafond du mois'], duMois.map((x) => [esc(nomCat(x.categorie)) + ex(x), E(x.plafond)]));
    }

    // Dettes et crédits.
    const det = lignes(d.dettes);
    if (det.length) h += '<h2>Mes dettes et crédits</h2>'
      + table(['Libellé', 'Organisme', 'Capital', 'Taux', 'Mensualité', 'Prochaine échéance'], det.map((x) => [esc(x.libelle) + ex(x), esc(x.organisme || '—'), E(x.capital), x.taux != null ? String(x.taux).replace('.', ',') + ' %' : '—', x.mensualite ? E(x.mensualite) : '—', x.prochaine ? dateL(x.prochaine) : '—']));

    // Objectifs.
    const obj = lignes(d.objectifs);
    if (obj.length) h += '<h2>Mes objectifs d’épargne</h2>'
      + table(['Objectif', 'Montant visé', 'Déjà mis de côté', 'Reste à mettre'], obj.map((x) => [esc(x.libelle) + ex(x), E(x.cible), E(x.deja || 0), E(Math.max(0, x.cible - (x.deja || 0)))]));

    // Économies.
    const eco = lignes(d.economies);
    if (eco.length) h += '<h2>Mes économies repérées</h2>'
      + table(['Économie', 'Par mois', 'État'], eco.map((x) => [esc(x.libelle) + ex(x), E(x.montant_mensuel), (STATUTS_ECO[x.statut] || esc(x.statut)) + (x.constatee_le ? ' le ' + dateL(x.constatee_le) : '')]));

    // Recommandations du coach.
    const reco = lignes(d.recommandations);
    if (reco.length) h += '<h2>Les recommandations de mon coach</h2><ul>' + reco.map((x) => '<li>' + esc(x.texte) + ex(x) + '</li>').join('') + '</ul>';

    if (!h) h = '<p>Vous n’avez encore rien enregistré dans Money Coach : ce rapport est vide pour le moment.</p>';

    return '<!DOCTYPE html>\n<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<title>Money Coach — Mon rapport de données</title><style>'
      + 'body{font-family:system-ui,sans-serif;max-width:46rem;margin:0 auto;padding:1.4rem;line-height:1.55;color:#1c2430;background:#fff}'
      + 'h1{font-size:1.6rem;margin-bottom:.2rem}h2{font-size:1.2rem;margin-top:2rem;border-bottom:2px solid #c9a227;padding-bottom:.3rem}'
      + 'table{border-collapse:collapse;width:100%;margin:.6rem 0}th,td{border:1px solid #d8d2c2;padding:.4rem .6rem;text-align:left;font-size:.95rem}'
      + 'th{background:#f7f5ef}td.n,th:nth-child(n+3){text-align:right}.resume{background:#f7f5ef;padding:.6rem .8rem;border-radius:.5rem}'
      + '.date,.pied,.ex,.vide{color:#5a6472}.pied{margin-top:2.5rem;font-size:.9rem;border-top:1px solid #d8d2c2;padding-top:.8rem}'
      + '@media print{h2{break-after:avoid}table{break-inside:avoid}}</style></head><body>'
      + '<h1>Money Coach — Mon rapport de données</h1><p class="date">Préparé le ' + dateL(a.auj) + '. Ce document présente, de façon lisible, toutes les informations que Money Coach conserve pour vous.</p>'
      + h
      + '<p class="pied">Document généré par Money Coach (WILL’N VEST) à votre demande. Il vous appartient : gardez-le pour vous, il contient vos informations personnelles.</p>'
      + '</body></html>';
  }

  if (typeof window !== 'undefined') window.rapportDonnees = rapportDonnees;
  if (typeof module !== 'undefined' && module.exports) module.exports = { rapportDonnees };
})();
