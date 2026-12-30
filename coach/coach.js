// MONEY COACH — contrôleur et affichage (trois espaces : MON ARGENT, MONEY COACH, MES ÉCONOMIES).
// Les calculs viennent du moteur (moteur.js), la compréhension des phrases du dialogue (dialogue.js),
// les données de la couche serveur (donnees.js). Tout texte saisi est échappé avant affichage.
(function () {
  'use strict';
  const M = self.MCMoteur, D = self.MCDialogue, B = self.MCDonnees, api = B.api;
  const K = self.MCCategories, C = self.MCConnaissances, L = self.MCLecteur, R = self.MCReleves;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const E = M.euros;
  const auj = () => M.iso(new Date());
  const dateFr = (iso) => (iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '');
  const nomCat = (c) => K.nom(c || 'autre');
  const nomMois = (mm) => new Date(Number(mm.slice(0, 4)), Number(mm.slice(5, 7)) - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

  const S = { vue: 'chargement', onglet: 'argent', etat: null, d: null, chat: [], conv: D.creer(), journal: null, importe: null, importProgres: '', offres: [], ia: null, abo: null, iaEnCours: false, occupe: false, erreur: null, budgetDettes: '' };

  function toast(msg, ko) { const t = $('#toast'); t.textContent = msg; t.className = 'on' + (ko ? ' ko' : ''); clearTimeout(toast.h); toast.h = setTimeout(() => { t.className = ''; }, 4200); }

  // ---------- Démarrage et contrôle d'accès ----------
  async function demarrer() {
    try {
      const s = await api.session();
      if (!s) { S.vue = 'connexion'; return afficher(); }
      const n = await api.niveau();
      if (n.aEntrer) { S.vue = 'code'; return afficher(); }
      await entrer();
    } catch (e) { S.vue = 'erreur'; S.erreur = e.message; afficher(); }
  }
  async function entrer() {
    S.etat = await api.etat();
    [S.ia, S.abo, S.credits, S.licences] = await Promise.all([api.iaEtat(), api.abonnement(), api.creditsInfo(), api.licenceEtat()].map((p) => p.catch(() => null)));
    if (!S.etat.acces) { S.vue = 'ferme'; return afficher(); }
    S.d = await api.charger();
    S.paie = await chargerPaie();
    S.vue = 'app';
    if (!S.chat.length) S.chat.push({ qui: 'coach', texte: 'Bonjour. Dites-moi une dépense, une rentrée d’argent ou posez une question. Je vous demanderai toujours confirmation avant d’enregistrer.' });
    afficher();
  }
  // Lecture seule des heures et du planning de MES HEURES, calculés avec le même moteur de paie que l'application.
  async function chargerPaie() {
    try {
      const h = api.heures ? await api.heures() : null;
      if (!h || typeof computeMonth !== 'function' || !self.MCPaie) return null;
      const a = MCPaie.analyser(h.etat, { computeMonth }, auj(), { detail: h.detail });
      if (a) a.source = h.source;
      return a;
    } catch (e) { return null; }
  }
  async function recharger() { S.d = await api.charger(); afficher(); }

  // ---------- Mémoire ----------
  const memLigne = (cle) => (S.d.memoire || []).find((m) => m.cle === cle);
  const mem = (cle) => { const l = memLigne(cle); return l ? l.valeur : null; };
  async function memoriser(cle, valeur, source) {
    const l = memLigne(cle);
    if (l) await api.modifier('memoire', l.id, { valeur, source: source || 'manuel' });
    else await api.ajouter('memoire', { cle, valeur, source: source || 'manuel' });
  }

  // ---------- Calculs de synthèse ----------
  function calculs() {
    const d = S.d, j = auj();
    const ch = M.chargesMensuelles(d.recurrents);
    const mens = d.dettes.reduce((s, x) => s + (x.mensualite || 0), 0);
    const moy = M.moyennesMensuelles(d.flux, j);
    const solde = mem('compte.solde');
    const epargne = mem('epargne.disponible');
    // Revenus : le salaire vient de MES HEURES quand des heures y sont saisies (plus juste quand les heures varient),
    // sinon des rentrées régulières déclarées, sinon de la moyenne des rentrées enregistrées.
    const P = S.paie && S.paie.aDesDonnees ? S.paie : null;
    const salaireDeclare = d.recurrents.filter((x) => x.type === 'revenu' && M.racineCat(x.categorie) === 'salaire').reduce((s, x) => s + M.mensuel(x), 0);
    const salaireMH = P ? (P.moyenneNet || (P.courant && P.courant.net) || null) : null;
    let revenus = null, sourceRev = null;
    if (salaireMH) { revenus = ch.revenus - salaireDeclare + salaireMH; sourceRev = 'mes_heures'; }
    else if (ch.revenus > 0) { revenus = ch.revenus; sourceRev = 'declares'; }
    else if (moy.possible && moy.entrees > 0) { revenus = moy.entrees; sourceRev = 'releves'; }
    // Salaire Mes Heures dans la prévision (faux découvert) : réglages de base posés par Willy le
    // 26/12/2026 (règle nationale intérim, voir MCPaie.REGLAGES_VERSEMENT) — mois travaillé payé entre
    // le 11 et le 13 du mois suivant, acompte déduit du solde. On compte chaque versement attendu à
    // sa date prudente (fin de fourchette, le 13), marqué « estimé ».
    // Si un salaire est déjà déclaré en récurrent, on ne le compte pas deux fois.
    // S'il ne reste aucun versement dans la fenêtre, on signale le salaire comme non compté au lieu
    // de laisser la prévision descendre en silence.
    const finPrev = solde && solde.date ? M.ajouterJours(solde.date, 45) : null;
    // Un salaire DÉCLARÉ ne compte que s'il tombe réellement dans la fenêtre : un récurrent sans date
    // ni jour de versement ne produit aucune échéance (le moteur ne devine pas) — il ne doit donc pas
    // bloquer l'injection du salaire Mes Heures, sinon la prévision reste vide en silence (cas réel
    // constaté sur la capture de Willy du 26/12/2026 : solde figé, aucun mouvement, aucun avertissement).
    const salaireDeclareDansFenetre = finPrev
      ? d.recurrents.filter((x) => x.type === 'revenu' && M.racineCat(x.categorie) === 'salaire' && x.actif !== false)
        .reduce((s, x) => s + M.echeances(x, M.ajouterJours(solde.date, 1), finPrev).length, 0)
      : 0;
    const prevusSalaire = !salaireDeclareDansFenetre && P && Array.isArray(P.versements) && finPrev
      ? P.versements.filter((v) => v.montant > 0 && v.au > solde.date && v.au <= finPrev)
        .map((v) => ({ jour: v.au, montant: v.montant, sens: 'entree', libelle: 'Salaire estimé (Mes heures)', note: 'Salaire de ' + v.nomMois + ' estimé d’après Mes heures (' + E(v.montant) + ') compté le ' + dateFr(v.au) + ' : versement attendu entre le ' + dateFr(v.du) + ' et le ' + dateFr(v.au) + ' (règle intérim : le mois travaillé est payé entre le 11 et le 13 du mois suivant), date prudente retenue' + (v.acompte > 0 ? ' ; acompte de ' + E(v.acompte) + ' déjà déduit de ce montant.' : '.') }))
      : [];
    const salaireNonCompte = !salaireDeclareDansFenetre && salaireMH && !prevusSalaire.length ? salaireMH : null;
    const notesPrev = salaireDeclare > 0 && !salaireDeclareDansFenetre && prevusSalaire.length
      ? ['Votre salaire déclaré (' + E(salaireDeclare) + ' par mois) n’a ni date ni jour de versement : il n’est pas compté tel quel. À la place, la prévision compte le salaire estimé de Mes heures aux dates Vernazza (11-13). Pour utiliser votre salaire déclaré, donnez-lui son jour habituel de versement.']
      : [];
    const prev = solde && Number.isFinite(solde.montant)
      ? M.prevision({ soldeDepart: solde.montant, dateSolde: solde.date, jours: 45, recurrents: d.recurrents, dettes: d.dettes.map((x) => ({ libelle: x.libelle, mensualite: x.mensualite, prochaine: x.prochaine })), courantesMensuelles: moy.possible ? moy.courantes : null, prevus: prevusSalaire, revenuNonCompte: salaireNonCompte ? { montant: salaireNonCompte, libelle: 'salaire estimé d’après Mes heures' } : null, notes: notesPrev })
      : { possible: false, raison: 'Dites-moi le solde actuel de votre compte pour que je calcule les prochaines semaines.' };
    return {
      ch, mens, moy, solde, epargne, revenus, prev, sourceRev, salaireMH, salaireDeclare,
      reste: M.resteDisponible(d.flux, d.recurrents, j),
      mois: M.resumeMois(d.flux, M.moisDe(j)),
      sante: M.sante({ revenusMensuels: revenus, chargesFixes: ch.total + mens, depensesVariables: moy.possible ? moy.courantes : NaN, mensualitesDettes: mens,
        epargneDisponible: epargne && Number.isFinite(epargne.montant) ? epargne.montant : NaN,
        depensesIndispensables: ch.charges + mens + (moy.possible ? moy.indispensablesVariables : 0) }),
      pistes: M.pistesEconomies(d.recurrents, d.flux, j).filter((p) => !d.economies.some((e) => e.origine === p.code)),
      anomalies: M.anomalies(d.flux, j),
      bilan: M.bilanEconomies(d.economies),
    };
  }

  // ---------- Affichage ----------
  function afficher() {
    const main = $('#main'), nav = $('#onglets');
    nav.hidden = S.vue !== 'app';
    if (S.vue === 'chargement') { main.innerHTML = '<p class="attente">Chargement…</p>'; return; }
    if (S.vue === 'erreur') { main.innerHTML = `<section class="carte"><h2>Impossible d’ouvrir MONEY COACH</h2><p>${esc(S.erreur)}</p><div class="rangee"><button class="btn" data-a="reessayer">Réessayer</button></div></section>`; return; }
    if (S.vue === 'connexion') { main.innerHTML = `<section class="carte"><h2>Connexion nécessaire</h2><p>Ouvrez d’abord <a href="../">Mes heures</a> et connectez-vous à votre compte sur ce téléphone, puis revenez ici.</p></section>`; return; }
    if (S.vue === 'code') {
      main.innerHTML = `<form class="carte" data-f="code"><h2>Double authentification</h2><p class="petit">Entrez le code à 6 chiffres de votre application d’authentification.</p>
        <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required aria-label="Code à 6 chiffres"><div class="rangee"><button class="btn">Valider</button></div></form>`;
      return;
    }
    if (S.vue === 'ferme') {
      const e = S.etat || {};
      main.innerHTML = e.administrateur && !e.actif
        ? `<section class="carte"><h2>MONEY COACH est éteint</h2><p>Le module est installé mais coupé. Vous seul (administrateur avec double authentification) pouvez l’allumer. Personne d’autre n’y aura accès.</p><div class="rangee"><button class="btn" data-a="allumer">Allumer MONEY COACH</button></div></section>`
        : vueActivation() + vueAbonnement();
      return;
    }
    document.querySelectorAll('#onglets button').forEach((b) => { if (b.dataset.onglet === S.onglet) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    const c = calculs();
    main.innerHTML = (B.demo ? '<p class="carte petit">Mode démonstration (ordinateur de développement) : données fictives en mémoire, rien n’est enregistré.</p>' : '')
      + (S.onglet === 'argent' ? vueArgent(c) : S.onglet === 'coach' ? vueCoach(c) : vueEconomies(c));
    if (S.onglet === 'coach') { const z = $('#chat'); if (z) z.scrollTop = z.scrollHeight; }
  }

  const ligne = (lib, mt, extra) => `<li><span class="lib">${lib}</span>${extra || ''}<span class="mt">${mt}</span></li>`;
  // Liste groupée : catégorie principale (« en général ») puis ses détails. filtre : 'depenses', 'revenus' ou rien.
  function optionsCat(sel, filtre) {
    let h = '', ouvert = false;
    for (const e of K.liste(filtre)) {
      const o = `<option value="${e.cle}"${e.cle === sel ? ' selected' : ''}>`;
      if (!e.niveau) { if (ouvert) h += '</optgroup>'; h += `<optgroup label="${esc(e.nom)}">${o}${esc(e.nom)} (en général)</option>`; ouvert = true; }
      else h += `${o}${esc(e.nom)}</option>`;
    }
    return h + (ouvert ? '</optgroup>' : '');
  }

  function vueArgent(c) {
    const d = S.d, r = c.reste;
    const hyp = (h) => `<ul class="hyp">${h.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    let html = `<section class="carte"><h2>Reste disponible ce mois-ci</h2>
      <p class="gros ${r.reste < 0 ? 'neg' : ''}">${E(r.reste)}</p>
      <ul class="lignes">${ligne('Reçu (enregistré)', E(r.recu))}${ligne('Dépensé (enregistré)', '− ' + E(r.depense))}
      ${r.transferts.nb ? ligne('<span class="petit">Transferts entre vos comptes, non comptés</span>', '<span class="petit">' + E(r.transferts.sortis) + ' envoyés<br>' + E(r.transferts.entres) + ' revenus</span>') : ''}
      ${r.chargesAVenir ? ligne('Charges régulières à venir', '− ' + E(r.chargesAVenir)) : ''}${r.chargesPasseesNonSaisies ? ligne('Charges passées non retrouvées', '− ' + E(r.chargesPasseesNonSaisies)) : ''}
      ${r.revenusAVenir + r.revenusNonConfirmes ? ligne('<span class="petit">Revenus attendus, non comptés</span>', '<span class="petit">' + E(r.revenusAVenir + r.revenusNonConfirmes) + '</span>') : ''}
      ${r.estimationsNonComptees ? ligne('<span class="petit">Estimations, non comptées</span>', '<span class="petit">' + E(r.estimationsNonComptees) + '</span>') : ''}</ul>${hyp(r.hypotheses)}</section>`;

    // Saisie rapide — visible sans ouvrir aucun menu : c'est LE geste quotidien (dépense en espèces,
    // imprévu, don, prêt à un proche…). Tout ce qui est enregistré ici compte immédiatement dans le
    // reste du mois et dans la prévision.
    html += `<section class="carte"><h2>Ajouter une dépense ou une rentrée</h2>
      <p class="petit">Le plus rapide : écrivez-la comme vous la diriez, dans l’onglet « Money coach » (« J’ai dépensé 20 € en espèces au marché », « J’ai prêté 50 € à Karim »). Ou utilisez ce formulaire — 10 secondes, et c’est compté partout.</p>
      <form data-f="flux"><div class="grille2"><div><label>Montant (€)</label><input name="montant" inputmode="decimal" required placeholder="Ex. 20"></div>
      <div><label>Sens</label><select name="sens"><option value="sortie">Dépense</option><option value="entree">Rentrée</option></select></div>
      <div><label>Catégorie</label><select name="categorie">${optionsCat('courses')}</select></div>
      <div><label>Date</label><input name="jour" type="date" value="${auj()}" max="${auj()}" required></div></div>
      <label>Libellé (facultatif)</label><input name="libelle" maxlength="120" placeholder="Ex. Marché en espèces, don, prêt à un proche…">
      <div class="rangee"><button class="btn">Ajouter</button></div></form></section>`;

    // Salaire d'après MES HEURES (lecture seule)
    const P = S.paie && S.paie.aDesDonnees ? S.paie : null;
    const hh = (h) => { const t = Math.round((h || 0) * 60); return Math.floor(t / 60) + ' h' + (t % 60 ? ' ' + String(t % 60).padStart(2, '0') : ''); };
    html += `<section class="carte"><h2>Mon salaire d’après Mes heures</h2>`;
    if (!P) html += `<p>${S.paie === null ? 'Vos données Mes heures ne sont pas lisibles sur ce téléphone : ouvrez <a href="../">Mes heures</a> une fois, connecté, puis revenez.' : 'Aucune heure dans <a href="../">Mes heures</a> pour l’instant. Ajoutez vos journées ou votre planning : j’estimerai votre paie et je l’utiliserai pour votre budget.'}</p>`;
    else {
      const m = P.courant;
      html += `<p class="petit">Calculé avec vos heures et vos règles de paie de Mes heures (lecture seule, rien n’est modifié). Estimation : le montant exact est sur la fiche de paie.</p>
        <ul class="lignes">${ligne(esc(m.nom.charAt(0).toUpperCase() + m.nom.slice(1)) + ` <span class="petit">${hh(m.heures)}${m.joursPrevus ? ', planning compris' : ''}</span>`, m.vide ? '—' : E(m.net || 0) + ' net')}
        ${P.mois.filter((x) => x.complet && !x.vide).reverse().map((x) => ligne(esc(x.nom.charAt(0).toUpperCase() + x.nom.slice(1)) + ` <span class="petit">${hh(x.heures)}</span>`, (x.bulletin !== null ? E(x.bulletin) + ' <span class="petit">fiche</span>' : E(x.net || 0)))).join('')}</ul>
        ${P.moyenneNet ? `<p>Paie nette moyenne : <b>${E(P.moyenneNet)}</b> par mois${P.netHoraire ? ', soit en moyenne ' + E(P.netHoraire) + ' net par heure travaillée (majorations comprises : heures supplémentaires, nuit, dimanche — ce n’est pas le taux de base de la fiche de paie)' : ''}. ${c.sourceRev === 'mes_heures' ? 'C’est le salaire que j’utilise pour vos calculs.' : ''}</p>` : ''}
        ${P.prochains.length ? `<p class="petit">Prochaine journée : ${dateFr(P.prochains[0].date)}, ${esc(P.prochains[0].debut)} – ${esc(P.prochains[0].fin)}.</p>` : ''}`;
    }
    html += `</section>`;

    // Compte et prévision
    const p = c.prev;
    html += `<section class="carte"><h2>Mon compte dans les 45 jours</h2>`;
    if (!p.possible) html += `<p>${esc(p.raison)}</p>`;
    else {
      html += `<p>Solde donné le ${dateFr(c.solde.date)} : <b>${E(c.solde.montant)}</b>. Fin de période (${dateFr(p.au)}) : <b class="${p.soldeFinal < 0 ? 'neg' : ''}">${E(p.soldeFinal)}</b>.</p>
        <p>Point le plus bas : <b class="${p.minimum.solde < 0 ? 'neg' : ''}">${E(p.minimum.solde)}</b> le ${dateFr(p.minimum.jour)}. ${p.risqueDecouvert ? '<span class="badge ko">risque de découvert le ' + dateFr(p.premierSousSeuil) + (p.revenuNonCompte ? ' — calculé sans votre salaire' : '') + '</span>' : '<span class="badge ok">pas de découvert prévu</span>'}</p>
        ${p.revenuNonCompte ? `<div class="alerte"><b>Attention :</b> cette prévision ne compte pas votre salaire estimé d’après Mes heures (${E(p.revenuNonCompte.montant)}), car sa date de versement n’est pas connue. ${p.risqueDecouvert ? 'Le risque de découvert affiché peut donc disparaître dès que ce salaire arrive.' : 'Votre marge réelle sera plus large que ce qui est affiché.'} Pour une prévision qui le compte, déclarez votre salaire dans « Rentrées et charges régulières » avec sa date habituelle.</div>` : ''}
        <p class="petit">Fiabilité : ${esc(p.fiabilite)}.</p>${courbe(p.courbe)}${hyp(p.hypotheses)}`;
      if (c.solde.date < M.ajouterJours(auj(), -7)) html += '<p class="petit">Ce solde date de plus d’une semaine : mettez-le à jour pour une prévision juste.</p>';
    }
    html += `<form data-f="solde" class="rangee"><input name="montant" inputmode="decimal" placeholder="Solde actuel (ex. 850 ou -120)" aria-label="Solde actuel" required style="flex:1"><button class="btn doux">Mettre à jour</button></form></section>`;

    // Catégories et plafonds (une rentrée d'argent n'est jamais un plafond : signalée à part)
    const budgetsDepenses = d.budgets.filter((b) => !K.estRevenu(b.categorie));
    const fauxPlafonds = d.budgets.filter((b) => K.estRevenu(b.categorie));
    const suivi = M.suiviBudget(budgetsDepenses, d.flux, M.moisDe(auj()));
    const barre = (b) => (b ? `<div class="barre"><i class="${b.depasse ? 'ko' : ''}" style="width:${Math.min(100, b.pourcentage || 0)}%"></i></div><span class="petit">${b.pourcentage} % du plafond de ${E(b.plafond)}${b.depasse ? ' · dépassé de ' + E(-b.reste) : ' · reste ' + E(b.reste)}</span>` : '');
    const racines = Object.entries(c.mois.parRacine).sort((a, b) => b[1] - a[1]);
    html += `<section class="carte"><h2>Ce mois-ci par catégorie</h2>${racines.length ? '<ul class="lignes">' + racines.map(([p, v]) => {
      const sous = Object.entries(c.mois.parCategorie).filter(([k]) => M.racineCat(k) === p && k !== p).sort((a, b) => b[1] - a[1]);
      const detail = sous.length ? '<span class="petit">' + sous.map(([k, x]) => { const bs = suivi.find((b) => b.categorie === k); return esc(K.nom(k, true)) + ' ' + E(x) + (bs ? ' (' + bs.pourcentage + ' % du plafond)' : ''); }).join(' · ') + '</span>' : '';
      return `<li><span class="lib"><b>${esc(nomCat(p))}</b><br>${detail}${barre(suivi.find((b) => b.categorie === p))}</span><span class="mt">${E(v)}</span></li>`;
    }).join('') + '</ul>' : '<p class="petit">Aucune dépense enregistrée ce mois-ci.</p>'}
      ${suivi.filter((b) => !b.depense).map((b) => `<p class="petit">${esc(nomCat(b.categorie))} : 0 € sur ${E(b.plafond)}</p>`).join('')}
      ${fauxPlafonds.length ? `<div class="alerte"><b>À corriger :</b> ${fauxPlafonds.map((b) => esc(nomCat(b.categorie)) + ' ' + E(b.plafond)).join(', ')} ${fauxPlafonds.length > 1 ? 'sont des rentrées' : 'est une rentrée'} d’argent, pas ${fauxPlafonds.length > 1 ? 'des plafonds' : 'un plafond'} de dépense. Un plafond sert à limiter une dépense (courses, restaurant…). Vos revenus vont dans « Rentrées et charges régulières », plus bas.
        <div class="rangee">${fauxPlafonds.map((b) => `<button class="btn mini" data-a="convertirBudget" data-id="${esc(b.id)}">Transformer « ${esc(nomCat(b.categorie))} » en revenu régulier</button>`).join('')}</div></div>` : ''}
      <details><summary>Fixer un plafond pour une dépense</summary><p class="petit">Choisissez une catégorie entière (« Courses (en général) ») ou un détail (« Boulangerie, pâtisserie »). La barre devient rouge si vous dépassez. Valable pour le mois en cours.</p><form data-f="budget" class="grille2"><select name="categorie" aria-label="Catégorie">${optionsCat('courses', 'depenses')}</select><input name="plafond" inputmode="decimal" placeholder="Plafond (€)" required aria-label="Plafond"><button class="btn doux">Enregistrer</button></form></details>
      <details><summary>Repère 50/30/20</summary>${repartition(c)}</details></section>`;

    // Opérations
    const derniers = [...d.flux].sort((a, b) => (a.jour < b.jour ? 1 : -1)).slice(0, 15);
    html += `<section class="carte"><h2>Dernières opérations</h2>${derniers.length ? '<ul class="lignes">' + derniers.map((f) => ligne(
      `${esc(f.libelle || nomCat(f.categorie))}<br><span class="petit">${dateFr(f.jour)} · ${esc(nomCat(f.categorie))}${f.statut === 'estime' ? ' · <span class="badge att">estimation</span>' : ''}${f.essai ? ' · <span class="badge gris">exemple</span>' : ''}</span>`,
      `<span class="${f.sens === 'entree' && !K.estTransfert(f.categorie) ? 'pos' : ''}">${K.estTransfert(f.categorie) ? '⇄' : f.sens === 'entree' ? '+' : '−'} ${E(f.montant)}</span>`,
      `<button class="btn mini doux" data-a="suppr" data-t="flux" data-id="${esc(f.id)}" aria-label="Supprimer">✕</button>`)).join('') + '</ul>' : '<p class="petit">Rien pour l’instant. Le plus simple : l’onglet Money coach, « J’ai dépensé 65 € au supermarché hier ».</p>'}
      <details><summary>Ajouter une opération (avec estimation)</summary><form data-f="flux"><div class="grille2"><div><label>Sens</label><select name="sens"><option value="sortie">Dépense</option><option value="entree">Rentrée</option></select></div>
        <div><label>Montant (€)</label><input name="montant" inputmode="decimal" required></div><div><label>Date</label><input name="jour" type="date" value="${auj()}" max="${auj()}" required></div>
        <div><label>Catégorie</label><select name="categorie">${optionsCat('courses')}</select></div></div><label>Libellé (facultatif)</label><input name="libelle" maxlength="120" placeholder="Ex. Boulangerie du marché">
        <label>Nature</label><select name="statut"><option value="reel">Réelle (déjà payée ou reçue)</option><option value="estime">Estimation (pas encore reçue)</option></select><div class="rangee"><button class="btn">Ajouter</button></div></form></details>
      <details${S.importe || S.importProgres ? ' open' : ''}><summary>Importer un relevé bancaire</summary><p class="petit">Formats acceptés : <b>PDF</b> de la banque, <b>photo ou capture d’écran</b> (JPG, PNG…), <b>Excel</b>, OpenOffice, CSV, OFX, QIF, XML bancaire ou texte. Le fichier est lu sur ce téléphone, rien n’est envoyé ailleurs. Vous vérifiez chaque ligne avant d’enregistrer. Aucune connexion à votre banque.</p>
        <label class="btn doux fichier">Choisir un fichier<input type="file" accept="${esc(L.ACCEPT)}" data-a="releve" aria-label="Relevé bancaire"></label>
        ${S.importProgres ? `<p class="petit" role="status">${esc(S.importProgres)}</p>` : ''}${S.importe ? apercuImport() : ''}</details></section>`;

    // Rentrées et charges régulières : plusieurs lignes possibles pour une même catégorie, regroupées avec sous-total.
    const TYPES = [['revenu', 'Revenus'], ['charge', 'Charges'], ['abonnement', 'Abonnements']];
    const mensuelDe = (xs) => xs.reduce((s, x) => s + M.mensuel(x), 0);
    html += `<section class="carte"><h2>Rentrées et charges régulières</h2><p class="petit">Ce qui revient chaque mois (ou chaque semaine, trimestre, année). Vous pouvez ajouter plusieurs lignes dans la même catégorie, par exemple plusieurs commerces pour les courses.</p>`;
    for (const [t, titre] of TYPES) {
      const lignes = d.recurrents.filter((x) => x.type === t);
      if (!lignes.length) continue;
      const groupes = {};
      for (const x of lignes) (groupes[M.racineCat(x.categorie)] = groupes[M.racineCat(x.categorie)] || []).push(x);
      html += `<h3>${titre} · ${E(mensuelDe(lignes))} par mois</h3><ul class="lignes">` + Object.entries(groupes).sort((a, b) => mensuelDe(b[1]) - mensuelDe(a[1])).map(([p, xs]) =>
        (xs.length > 1 ? `<li class="groupe"><span class="lib"><b>${esc(nomCat(p))}</b> <span class="petit">(${xs.length} lignes)</span></span><span class="mt">${E(mensuelDe(xs))}/mois</span></li>` : '')
        + xs.map((x) => ligne(`${xs.length > 1 ? '<span class="retrait">' : ''}${esc(x.libelle)}<br><span class="petit">${esc(nomCat(x.categorie))} · ${esc(x.frequence)}${x.jour ? ' · le ' + x.jour : ''}${x.frequence !== 'mensuel' ? ' · ' + E(M.mensuel(x)) + '/mois' : ''}</span>${xs.length > 1 ? '</span>' : ''}`,
          `<span class="${t === 'revenu' ? 'pos' : ''}">${E(x.montant)}</span>`, `<button class="btn mini doux" data-a="suppr" data-t="recurrents" data-id="${esc(x.id)}" aria-label="Supprimer">✕</button>`)).join('')).join('') + '</ul>';
    }
    if (!d.recurrents.length) html += '<p class="petit">Aucune ligne pour l’instant. Ajoutez votre salaire, vos aides, votre loyer, vos factures et vos abonnements avec le formulaire ci-dessous, ou dites-le dans Money coach : « Mon loyer est de 600 € par mois, le 5 ».</p>';
    html += `<p class="petit">Par mois : revenus ${E(c.ch.revenus)} · charges ${E(c.ch.charges)} · abonnements ${E(c.ch.abonnements)}.</p>
      <details${d.recurrents.length ? '' : ' open'}><summary>Ajouter une rentrée ou une charge régulière</summary><form data-f="recurrent"><div class="grille2">
        <div><label>Type</label><select name="type" data-a="typeRecurrent"><option value="charge">Charge (loyer, facture…)</option><option value="abonnement">Abonnement</option><option value="revenu">Revenu (salaire, aide…)</option></select></div>
        <div><label>Montant (€)</label><input name="montant" inputmode="decimal" required></div>
        <div><label>Fréquence</label><select name="frequence"><option value="mensuel">Chaque mois</option><option value="hebdomadaire">Chaque semaine</option><option value="trimestriel">Chaque trimestre</option><option value="annuel">Chaque année</option></select></div>
        <div><label>Jour du mois (facultatif)</label><input name="jour" inputmode="numeric" placeholder="1 à 31"></div></div>
        <label>Catégorie</label><select name="categorie" data-role="catRecurrent">${optionsCat('logement', 'depenses')}</select>
        <label>Nom (ex. « Boucherie Martin », « Forfait mobile »)</label><input name="libelle" maxlength="120">
        <div class="rangee"><button class="btn">Ajouter</button></div></form></details></section>`;

    // Crédits
    html += vueDettes(c);
    // Projets
    html += vueProjets(c);
    // Santé
    html += `<section class="carte"><h2>Indicateur de santé financière</h2>${c.sante.synthese !== null ? `<p class="gros">${c.sante.synthese}<span class="petit"> / 100</span></p>` : ''}<p class="petit">${esc(c.sante.message)}</p>
      <ul class="lignes">${c.sante.dimensions.map((x) => ligne(`<b>${esc(x.nom)}</b><br><span class="petit">${esc(x.explication)}</span>`,
        x.note === null ? '<span class="badge gris">non évalué</span>' : `<span class="badge ${x.niveau === 'solide' ? 'ok' : x.niveau === 'fragile' ? 'att' : 'ko'}">${{ solide: 'solide', fragile: 'fragile', a_renforcer: 'à renforcer' }[x.niveau]}</span>`)).join('')}</ul></section>`;
    return html;
  }

  function repartition(c) {
    if (!c.revenus) return '<p class="petit">Répartition 50/30/20 : il me faut vos revenus mensuels (ajoutez votre salaire en revenu régulier).</p>';
    const moy = c.moy.possible ? c.moy : null;
    const parCat = {};
    for (const x of S.d.recurrents) if (x.type !== 'revenu') parCat[x.categorie] = (parCat[x.categorie] || 0) + M.mensuel(x);
    for (const x of S.d.dettes) parCat.credit = (parCat.credit || 0) + (x.mensualite || 0);
    // Dépenses courantes moyennes : la part indispensable (courses, santé, transport, enfants) compte en besoins, le reste en envies.
    if (moy) { parCat.courses = (parCat.courses || 0) + moy.indispensablesVariables; parCat.loisirs = (parCat.loisirs || 0) + (moy.courantes - moy.indispensablesVariables); }
    const b = M.budget503020(c.revenus, parCat, 0);
    return `<h3>Repère 50/30/20 (revenus ${E(c.revenus)}/mois)</h3><ul class="lignes">${ligne('Indispensable (cible 50 %)', E(b.reel.besoins) + ' / ' + E(b.cible.besoins))}${ligne('Envies (cible 30 %)', E(b.reel.envies) + ' / ' + E(b.cible.envies))}${ligne('Épargne (cible 20 %)', E(b.cible.epargne))}</ul>${b.adaptation ? `<p class="petit">${esc(b.adaptation)}</p>` : ''}<p class="petit">Repère calculé avec vos dépenses régulières${moy ? ' et la moyenne de vos ' + moy.nbMois + ' derniers mois' : ''}. Ce n’est pas une obligation.</p>`;
  }

  function vueDettes(c) {
    const d = S.d;
    let html = `<section class="carte"><h2>Crédits et dettes</h2>`;
    if (!d.dettes.length) return html + '<p class="petit">Aucun. Exemple : « Je dois 3 000 € à Cofidis, 120 € par mois, 19,9 % ».</p></section>';
    html += '<ul class="lignes">' + d.dettes.map((x) => {
      const a = M.amortissement(x.capital, x.taux, x.mensualite);
      return ligne(`${esc(x.libelle)}<br><span class="petit">${x.taux === null ? 'taux inconnu' : String(x.taux).replace('.', ',') + ' %'} · ${x.mensualite ? E(x.mensualite) + '/mois' : 'mensualité inconnue'}${a.possible && a.mois ? ' · fin dans ' + a.mois + ' mois, ' + E(a.interets) + ' d’intérêts' : a.raison ? ' · ' + esc(a.raison) : ''}</span>`,
        E(x.capital), `<button class="btn mini doux" data-a="suppr" data-t="dettes" data-id="${esc(x.id)}" aria-label="Supprimer">✕</button>`);
    }).join('') + '</ul>';
    if (c.revenus) { const t = M.tauxEndettement(c.mens, c.revenus); html += `<p>Taux d’endettement : <b>${String(t.pourcentage).replace('.', ',')} %</b> <span class="badge ${t.niveau === 'eleve' ? 'ko' : t.niveau === 'a_surveiller' ? 'att' : 'ok'}">${{ eleve: 'élevé', a_surveiller: 'à surveiller', raisonnable: 'raisonnable' }[t.niveau]}</span></p><p class="petit">${esc(t.repere)}</p>`; }
    if (d.dettes.length >= 2) {
      html += `<details${S.budgetDettes ? ' open' : ''}><summary>Comparer deux façons de rembourser plus vite</summary><form data-f="strategie" class="rangee"><input name="budget" inputmode="decimal" placeholder="Budget total par mois (€)" value="${esc(S.budgetDettes)}" style="flex:1" aria-label="Budget mensuel"><button class="btn doux">Comparer</button></form>`;
      const bm = M.centimes(S.budgetDettes);
      if (bm > 0) {
        const s = M.strategiesDettes(d.dettes, bm);
        html += s.possible ? `<ul class="lignes">${ligne('<b>Avalanche</b> (taux le plus élevé d’abord)', s.avalanche.mois + ' mois · ' + E(s.avalanche.interets))}${ligne('<b>Boule de neige</b> (plus petite dette d’abord)', s.bouleDeNeige.mois + ' mois · ' + E(s.bouleDeNeige.interets))}</ul>
          <p>${s.economieAvalanche > 0 ? 'L’avalanche coûte ' + E(s.economieAvalanche) + ' d’intérêts en moins. La boule de neige solde plus vite une première dette, ce qui motive.' : 'Les deux méthodes coûtent la même chose ici.'}</p><p class="petit">${esc(s.prudence)}${s.manquantes.length ? ' Non comptées (taux ou mensualité inconnus) : ' + esc(s.manquantes.join(', ')) + '.' : ''}</p>`
          : `<p class="petit">${esc(s.raison)}</p>`;
      }
      html += '</details>';
    }
    return html + '</section>';
  }

  function vueProjets(c) {
    const d = S.d, j = auj();
    let html = `<section class="carte"><h2>Épargne et projets</h2>`;
    html += `<p>Épargne disponible : ${c.epargne ? '<b>' + E(c.epargne.montant) + '</b> <span class="petit">(au ' + dateFr(c.epargne.date) + ')</span>' : '<span class="petit">non renseignée. Dites par exemple « J’ai 2 000 € d’épargne ».</span>'}</p>`;
    const indisp = c.ch.charges + c.mens + (c.moy.possible ? c.moy.indispensablesVariables : 0);
    const pr = M.precaution(indisp, c.epargne ? c.epargne.montant : 0);
    if (pr.possible) html += `<p class="petit">Épargne de précaution conseillée : ${E(pr.cible)} (3 mois de dépenses indispensables).${c.epargne ? ' Vous en couvrez ' + String(pr.couvertureMois).replace('.', ',') + ' mois.' : ''}</p>`;
    if (c.revenus && c.moy.possible) { const ce = M.capaciteEpargne(c.revenus, c.ch.total + c.mens, c.moy.courantes); if (ce.possible) html += `<p class="petit">Capacité d’épargne estimée : <b>${E(ce.mensuelle)}</b> par mois (${String(ce.pourcentage).replace('.', ',')} %).</p>`; }
    html += d.objectifs.length ? '<ul class="lignes">' + d.objectifs.map((o) => {
      const p = M.planProjet({ cible: o.cible, deja: o.deja, echeance: o.echeance, aujourdhui: j });
      const pc = Math.min(100, Math.round(((o.deja || 0) * 100) / o.cible));
      return `<li><span class="lib">${esc(o.libelle)}<div class="barre"><i style="width:${pc}%"></i></div><span class="petit">${E(o.deja || 0)} sur ${E(o.cible)}${o.echeance ? ' · avant le ' + dateFr(o.echeance) : ''}${p.possible && p.parMois ? ' · ' + E(p.parMois) + ' par mois' : p.atteint ? ' · atteint' : ''}</span></span>
        <span><button class="btn mini doux" data-a="verser" data-id="${esc(o.id)}">+ verser</button> <button class="btn mini doux" data-a="suppr" data-t="objectifs" data-id="${esc(o.id)}" aria-label="Supprimer">✕</button></span></li>`;
    }).join('') + '</ul>' : '<p class="petit">Aucun projet. Exemple : « Je veux mettre 1 000 € de côté pour les vacances en juillet ».</p>';
    return html + '</section>';
  }

  function courbe(points) {
    if (!points || points.length < 2) return '';
    const W = 600, H = 120, xs = points.map((p) => Date.parse(p.jour)), ys = points.map((p) => p.solde);
    const x0 = Math.min(...xs), x1 = Math.max(...xs) || x0 + 1, y0 = Math.min(0, ...ys), y1 = Math.max(0, ...ys) || 1;
    const X = (x) => ((x - x0) / (x1 - x0 || 1)) * (W - 10) + 5, Y = (y) => H - 8 - ((y - y0) / (y1 - y0 || 1)) * (H - 16);
    let dpath = `M${X(xs[0]).toFixed(1)},${Y(ys[0]).toFixed(1)}`;
    for (let i = 1; i < points.length; i++) dpath += ` H${X(xs[i]).toFixed(1)} V${Y(ys[i]).toFixed(1)}`;
    return `<svg class="courbe" viewBox="0 0 ${W} ${H}" role="img" aria-label="Évolution prévue du solde"><line x1="0" x2="${W}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" stroke="#e5605a" stroke-dasharray="4 4" stroke-width="1"/><path d="${dpath}" fill="none" stroke="#4a9eea" stroke-width="2.5"/></svg>`;
  }

  // Aperçu modifiable : chaque ligne peut être décochée, changée de sens ou de catégorie avant l'enregistrement.
  function apercuImport() {
    const im = S.importe;
    if (!im.ok) return `<p class="neg">${esc(im.raison)}</p><div class="rangee"><button class="btn doux" data-a="annulerImport">Fermer</button></div>`;
    const ops = im.operations, n = ops.filter((o) => o.garder).length, aVerifier = ops.filter((o) => o.sensDeduit).length;
    const total = (f) => ops.filter((o) => o.garder && f(o)).reduce((s, o) => s + o.montant, 0), tr = (o) => K.estTransfert(o.categorie);
    const sorties = total((o) => o.sens === 'sortie' && !tr(o)), entrees = total((o) => o.sens === 'entree' && !tr(o)), transferts = total(tr);
    return `<p>${ops.length + im.doublons} opérations lues · <b>${ops.length} nouvelles</b>${im.doublons ? ' · ' + im.doublons + ' déjà enregistrées (ignorées)' : ''}${im.rejets && im.rejets.length ? ' · ' + im.rejets.length + ' lignes illisibles écartées' : ''}.</p>
      ${im.ocr ? '<p class="alerte">Relevé lu sur une image : vérifiez chaque montant et chaque date avant d’enregistrer (la lecture d’une photo peut se tromper d’un chiffre).</p>' : ''}
      ${aVerifier ? `<p class="petit"><span class="badge att">sens à vérifier</span> sur ${aVerifier} ligne(s) : je n’ai pas pu savoir avec certitude s’il s’agit d’une dépense ou d’une rentrée.</p>` : ''}
      ${im.avertissement ? `<p class="petit">${esc(im.avertissement)}</p>` : ''}
      ${ops.length ? `<div class="rangee"><button class="btn mini doux" data-a="impTout" data-v="1">Tout cocher</button><button class="btn mini doux" data-a="impTout" data-v="0">Tout décocher</button></div>
      <ul class="lignes import">${ops.map((o, i) => `<li class="${o.garder ? '' : 'ecarte'}"><input type="checkbox" data-a="impSel" data-i="${i}"${o.garder ? ' checked' : ''} aria-label="Garder cette ligne">
        <span class="lib">${esc(o.libelle || '(sans libellé)')}<br><span class="petit">${dateFr(o.jour)}${o.sensDeduit ? ' · <span class="badge att">sens à vérifier</span>' : ''}${tr(o) ? ' · <span class="badge gris">transfert, non compté</span>' : ''}</span>
        <span class="choix"><select data-a="impSens" data-i="${i}" aria-label="Sens"><option value="sortie"${o.sens === 'sortie' ? ' selected' : ''}>Dépense</option><option value="entree"${o.sens === 'entree' ? ' selected' : ''}>Rentrée</option></select>
        <select data-a="impCat" data-i="${i}" aria-label="Catégorie">${optionsCat(o.categorie, o.sens === 'entree' ? 'revenus' : 'depenses')}</select></span></span>
        <span class="mt ${o.sens === 'entree' && !tr(o) ? 'pos' : ''}">${tr(o) ? '⇄' : o.sens === 'entree' ? '+' : '−'} ${E(o.montant)}</span></li>`).join('')}</ul>
      <p class="petit">Sélection : ${n} opérations · dépenses ${E(sorties)} · rentrées ${E(entrees)}${transferts ? ' · transferts entre vos comptes, non comptés : ' + E(transferts) : ''}.</p>` : ''}
      <div class="rangee">${n ? `<button class="btn" data-a="importer">Enregistrer la sélection (${n})</button>` : ''}<button class="btn doux" data-a="annulerImport">Annuler</button></div>`;
  }
  async function lireReleve(f) {
    S.importe = null; S.importProgres = 'Lecture de « ' + f.name + ' »…'; afficher();
    const r = await L.lire(f, (t) => { S.importProgres = t; const z = document.querySelector('[role=status]'); if (z) z.textContent = t; });
    S.importProgres = '';
    if (r.ok) {
      const tri = R.sansDoublons(r.operations, S.d.flux);
      r.doublons = tri.doublons;
      r.operations = tri.nouvelles.sort((a, b) => (a.jour < b.jour ? 1 : -1)).map((o) => ({ ...o, garder: true, categorie: D.categorie(o.libelle, o.sens) || (o.sens === 'entree' ? 'autres_revenus' : 'autre') }));
      if (!r.operations.length && !r.doublons) { r.ok = false; r.raison = 'Aucune opération trouvée dans ce fichier.'; }
    }
    S.importe = r; afficher();
  }

  function vueCoach(c) {
    let html = `<section class="carte"><div class="chat" id="chat" aria-live="polite">${S.chat.map((m) => `<div class="bulle ${m.qui}">${esc(m.texte)}</div>`).join('')}${S.iaEnCours ? '<div class="bulle coach">Je réfléchis…</div>' : ''}</div>
      ${S.conv.attente && !S.conv.attente.manque ? '<div class="rangee"><button class="btn" data-a="dire" data-texte="oui">Oui, enregistrer</button><button class="btn doux" data-a="dire" data-texte="non">Non</button></div>' : ''}
      <form class="saisie" data-f="chat"><input name="texte" autocomplete="off" maxlength="500" placeholder="Écrivez ici…" aria-label="Message"><button class="btn">Envoyer</button></form>
      <div class="suggestions">${['Fais le point', 'Combien je vais toucher ce mois-ci ?', 'Où part mon argent ?', 'Combien il me reste ?', 'Est-ce que je vais être à découvert ?', 'D’où viennent tes chiffres ?', 'Comment faire des économies ?', 'Que dois-tu savoir de moi ?', 'aide'].map((s) => `<button data-a="dire" data-texte="${esc(s)}">${esc(s)}</button>`).join('')}</div></section>`;
    html = vueConsentement() + html + fiches();
    html += `<section class="carte"><h2>Rapport du mois</h2><p class="petit">Un résumé imprimable ou à enregistrer en PDF (menu du navigateur → Imprimer).</p><div class="rangee"><button class="btn doux" data-a="rapport">Afficher le rapport</button></div>${S.rapport ? rapport(c) : ''}</section>`;
    html += vueAbonnement() + reglages();
    return html;
  }

  // ---------- IA (Claude, d'Anthropic) : seulement si le serveur l'a allumée ET si la personne a dit oui ----------
  const accordIA = () => !!(mem('ia.consentement') || {}).oui;
  const iaPrete = () => !!(S.ia && S.ia.active && accordIA());
  function vueConsentement() {
    if (!S.ia || !S.ia.active) return '';
    if (accordIA()) return '<p class="petit">Réponses rédigées par une intelligence artificielle : elle peut se tromper. Les montants viennent des calculs de l’application. Pour l’arrêter : « Ce que je sais de vous » → Réponses par IA → Oublier. <a href="confidentialite.html" target="_blank" rel="noopener">Confidentialité</a>.</p>';
    if (mem('ia.consentement')) return '<section class="carte"><div class="rangee"><button class="btn doux" data-a="iaOui">Activer les réponses par IA</button></div></section>';
    return `<section class="carte"><h2>Réponses par intelligence artificielle</h2><p>Le coach peut répondre librement à vos questions grâce à l’IA Claude.</p>
      <ul class="hyp"><li><b>Ce qui est envoyé à chaque question :</b> votre question, les derniers messages de la conversation, le calcul de l’application et vos totaux (revenus, charges, dépenses par catégorie, crédits, épargne, heures).</li>
      <li><b>Ce qui n’est pas envoyé :</b> votre nom, votre e-mail, vos relevés et la liste complète de vos opérations. Un calcul peut toutefois citer un libellé que vous avez enregistré (par exemple « Netflix »). Les IBAN, numéros de carte, e-mails et téléphones que vous écririez sont retirés.</li>
      <li>Ces informations sont traitées par Anthropic, société américaine, selon ses règles de conservation. MONEY COACH ne garde ni vos questions ni les réponses.</li>
      <li>C’est facultatif : sans l’IA, le coach répond avec ses règles et ses calculs.</li>
      <li><a href="confidentialite.html" target="_blank" rel="noopener">Lire la page de confidentialité complète</a>.</li></ul>
      <div class="rangee"><button class="btn" data-a="iaOui">J’accepte</button><button class="btn doux" data-a="iaNon">Non merci</button></div></section>`;
  }
  // Totaux seulement, en euros : ni libellé d'opération, ni nom de personne, de banque ou d'organisme.
  function contexteIA(c) {
    const e = (v) => (Number.isFinite(v) ? Math.round(v) / 100 : null), P = S.paie && S.paie.aDesDonnees ? S.paie : null, r = c.reste;
    const parCat = (o) => Object.fromEntries(Object.entries(o || {}).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => [nomCat(k), e(v)]));
    const [y, m] = auj().split('-').map(Number), dernier = M.resumeMois(S.d.flux, M.iso(new Date(y, m - 2, 1)).slice(0, 7));
    const moisPaie = (x) => x && { mois: x.nom, heures: x.heures, net_estime: e(x.net), net_fiche_de_paie: e(x.bulletin), jours_faits: x.joursFaits, jours_prevus: x.joursPrevus };
    // Calculs exacts faits ici plutôt que par l'IA : crédits, endettement, capacité d'épargne, moyennes, pistes chiffrées.
    const credit = (x, i) => {
      const t = x.taux === null || x.taux === undefined ? null : Number(x.taux), plan = (plus) => { const a = M.amortissement(x.capital, t, x.mensualite + plus); return a.possible ? { mois_restants: a.mois, interets_restants: e(a.interets) } : null; };
      return { credit: i + 1, reste_du: e(x.capital), taux: t, mensualite: e(x.mensualite), au_rythme_actuel: plan(0), avec_50_euros_de_plus_par_mois: plan(5000) };
    };
    const moy3 = M.moyennesParCategorie(S.d.flux, auj()), endet = M.tauxEndettement(c.mens, c.revenus), marge = c.moy.possible && c.revenus > 0 ? c.revenus - c.ch.total - c.mens - c.moy.courantes : null;
    const piste = (p) => { const x = S.d.recurrents.find((y) => y.id && y.id === p.recurrent_id); return { action: p.code.split('_')[0], poste: x ? nomCat(x.categorie) : p.code.startsWith('reduire_') ? nomCat(p.code.slice(8)) : p.code.startsWith('frais_') ? 'Frais bancaires' : 'Abonnements du même type', gain_possible_par_mois: e(p.montant_mensuel) || null }; };
    return {
      date: auj(), revenus_mensuels: e(c.revenus), origine_revenus: { mes_heures: 'heures saisies dans MES HEURES (estimation)', declares: 'revenus déclarés', releves: 'moyenne des rentrées' }[c.sourceRev] || 'inconnue',
      ce_mois: !r.recu && !r.depense && !S.d.recurrents.length ? null : { recu: e(r.recu), depense: e(r.depense), charges_restantes_deja_retirees_du_reste: e(r.chargesAVenir + r.chargesPasseesNonSaisies), revenus_attendus_non_comptes_dans_le_reste: e(r.revenusAVenir + r.revenusNonConfirmes), reste_disponible_final: e(r.reste), depenses_par_categorie: parCat(c.mois.parCategorie) },
      mois_dernier: dernier.nb ? { recu: e(dernier.entrees), depense: e(dernier.sorties), depenses_par_categorie: parCat(dernier.parCategorie) } : null,
      reguliers: S.d.recurrents.filter((x) => x.actif !== false).slice(0, 40).map((x) => ({ type: x.type, categorie: nomCat(x.categorie), par_mois: e(M.mensuel(x)), jour: x.jour || null })),
      charges_fixes_par_mois: e(c.ch.total), mensualites_credits: e(c.mens),
      credits: S.d.dettes.slice(0, 15).map(credit), taux_endettement_pourcent: endet.possible ? endet.pourcentage : null,
      moyenne_par_mois: moy3.nbMois ? { nombre_de_mois: moy3.nbMois, depenses_par_categorie: parCat(moy3.parCategorie) } : null, depenses_courantes_moyennes_par_mois: c.moy.possible ? e(c.moy.courantes) : null, marge_mensuelle_moyenne: e(marge),
      pistes_economies: c.pistes.slice(0, 10).map(piste), economies_deja_realisees_par_mois: e(c.bilan.realisees), informations_manquantes: etatInfos(c).filter((x) => !x.ok && !x.facultatif).map((x) => x.titre),
      solde_compte: c.solde ? { montant: e(c.solde.montant), date: c.solde.date } : null, epargne: c.epargne ? e(c.epargne.montant) : null,
      prevision: c.prev.possible ? { salaire_inclus: !c.prev.revenuNonCompte, jusqu_au: c.prev.au, solde_final: e(c.prev.soldeFinal), minimum: e(c.prev.minimum.solde ?? c.prev.minimum), decouvert_prevu_le: c.prev.risqueDecouvert ? c.prev.premierSousSeuil : null } : null,
      objectifs: S.d.objectifs.slice(0, 10).map((x) => ({ type: x.type, cible: e(x.cible), deja: e(x.deja), echeance: x.echeance || null })),
      travail: P ? { interim: P.interim, net_moyen: e(P.moyenneNet), heures_moyennes: P.moyenneHeures, net_par_heure: e(P.netHoraire), mois_en_cours: moisPaie(P.courant), mois_suivant: moisPaie(P.suivant) } : null,
    };
  }
  const REFUS_IA = { quota_jour: 'Vous avez atteint le nombre de réponses par IA pour aujourd’hui.', quota_mois: 'Vous avez atteint le nombre de réponses par IA pour ce mois-ci.', essai_ia: 'Vos 10 questions d’essai sont terminées. Activez votre abonnement pour continuer à discuter avec le coach.' };
  // Demande une réponse à l'IA ; en cas de refus ou de panne, la réponse calculée par les règles est donnée.
  async function demanderIA(question, calcul, historique) {
    S.iaEnCours = true; afficher();
    let r;
    try { r = await api.iaDemander({ question, calcul, historique, contexte: contexteIA(calculs()) }); } catch (e) { r = { refus: 'indisponible' }; }
    S.iaEnCours = false;
    if (r && r.reponse) return r.reponse;
    return calcul + '\n\n' + (REFUS_IA[r && r.refus] || 'L’IA n’est pas disponible pour le moment.') + ' Cette réponse vient des calculs de l’application.';
  }

  // ---------- Abonnement (page de paiement Stripe) ----------
  // Activation par licence à numéro unique (migration 07) : essai gratuit de 7 jours via la licence
  // provisoire, licence définitive après le paiement. Le numéro se colle ici ou dans la bulle de Mes heures.
  function vueActivation() {
    const L = S.licences || {}, p = L.provisoire, d = L.definitive, jour = (x) => new Date(x).toLocaleDateString('fr-FR');
    let h = '<section class="carte"><h2>Activez MONEY COACH</h2>';
    if (L.essai_en_cours && p) {
      h += `<p><b>Votre essai gratuit est en cours</b> jusqu’au ${jour(p.expire_le)}, avec 10 questions au coach incluses. Après l’essai, l’abonnement ci-dessous prend le relais — vos données sont conservées.</p>`;
    } else if (d && !d.activee_le) {
      h += `<p>Votre paiement est confirmé. <b>Collez votre numéro de licence définitive</b> ci-dessous pour activer Money Coach : il figure dans l’e-mail de confirmation de votre licence.</p>`;
    } else if (d && d.activee_le) {
      h += `<p>Votre licence définitive est activée. Si l’accès ne s’ouvre pas encore, c’est que le service n’est pas ouvert au public pour le moment.</p>`;
    } else if (p && !p.activee_le) {
      h += `<p>Voici votre <b>licence provisoire gratuite</b>. Copiez ce numéro, puis collez-le ci-dessous — ou dans la bulle Money Coach de Mes heures : votre essai de 7 jours démarre à l’activation.</p><p><b style="font-size:20px;letter-spacing:1px">${esc(p.numero)}</b></p>`;
    } else if (p && p.activee_le) {
      h += `<p>Votre essai gratuit est terminé. Pour continuer avec le coach, souscrivez ci-dessous : votre numéro de licence définitive vous sera envoyé par e-mail de confirmation.</p>`;
    } else {
      h += `<p>Essayez Money Coach <b>gratuitement pendant 7 jours</b> : recevez votre licence provisoire à numéro unique, collez-la ci-dessous ou dans la bulle de Mes heures, et l’essai démarre. Aucune carte bancaire demandée, un seul essai par compte.</p><div class="rangee"><button class="btn" data-a="licence-recevoir">Recevoir ma licence d’essai</button></div>`;
    }
    h += `<label class="petit" for="num-licence">Votre numéro de licence</label><input id="num-licence" autocomplete="off" autocapitalize="characters" placeholder="MC-P-______-______" style="width:100%;margin:6px 0 10px"><div class="rangee"><button class="btn" data-a="licence-activer">Activer</button></div>
      <p class="petit"><a href="accueil.html">Découvrir Money Coach : à quoi il sert, ses tarifs, comment ça marche</a></p></section>`;
    return h;
  }
  function vueAbonnement() {
    const a = S.abo; if (!a) return '';
    const essai = a.statut !== 'aucun' && !a.reel, ouvert = a.fin_acces && new Date(a.fin_acces) > new Date();
    if (a.statut === 'aucun' && !a.peut_souscrire) return '';
    const jour = (x) => new Date(x).toLocaleDateString('fr-FR');
    const etat = a.statut === 'aucun' ? '' : a.statut === 'impaye' ? 'Le dernier paiement n’est pas passé. Mettez à jour votre carte dans « Gérer mon abonnement ».'
      : a.statut === 'actif' && ouvert ? (a.resilie_le ? 'Résilié : accès jusqu’au ' + jour(a.fin_acces) + '. Vos données sont conservées au moins jusqu’au ' + jour(a.conserver_jusqu_au) + '.' : 'Actif. Prochain paiement le ' + jour(a.fin_acces) + '.')
      : 'Terminé.' + (a.conserver_jusqu_au ? ' Vos données sont conservées au moins jusqu’au ' + jour(a.conserver_jusqu_au) + '.' : '');
    return `<section class="carte"><h2>Mon abonnement</h2>${essai ? '<p class="petit"><b>Paiement de test :</b> aucun argent réel, aucun accès ouvert.</p>' : ''}${etat ? `<p>${esc(etat)}</p>` : ''}${S.licences && S.licences.definitive ? `<p class="petit">Votre licence définitive : <b>${esc(S.licences.definitive.numero)}</b> — c’est ce numéro qui active la bulle Money Coach dans Mes heures.</p>` : ''}
      ${a.peut_souscrire && !(ouvert && a.statut !== 'annule') ? '<p>19,90 € TTC le premier mois (licence de 10 € + abonnement de 9,90 €), puis 9,90 € TTC par mois. Sans engagement, résiliable à tout moment.</p><div class="rangee"><button class="btn" data-a="souscrire">Voir la page de paiement</button></div>' : ''}
      ${a.statut !== 'aucun' ? '<div class="rangee"><button class="btn doux" data-a="gererAbo">Gérer mon abonnement ou résilier</button></div>' : ''}${vueCredits(a, ouvert)}</section>`;
  }
  const REFUS_PAIEMENT = { NON_CONFIGURE: 'Le paiement n’est pas encore configuré.', DEJA_ABONNE: 'Vous avez déjà un abonnement en cours.', ACCES_REFUSE: 'Le paiement n’est pas ouvert à ce compte.', AUCUN_ABONNEMENT: 'Aucun abonnement à gérer.', PAIEMENT_REEL_NON_AUTORISE: 'Les paiements réels sont bloqués.', CONNEXION: 'Reconnectez-vous à Mes heures.', ABONNEMENT_REQUIS: 'Les crédits se rechargent avec un abonnement actif.', FORMULE_INCONNUE: 'Formule inconnue.', TARIF_INCORRECT: 'Le tarif est en cours de vérification. Réessayez plus tard.' };
  // Crédits de questions IA : achetés par lots de 12 mois, consommés après l'inclus de l'abonnement (100/mois).
  function vueCredits(a, ouvert) {
    if (!(ouvert && (a.statut === 'actif' || a.statut === 'impaye'))) return '';
    const c = S.credits || { solde: 0, prochaine_expiration: null };
    const exp = c.prochaine_expiration ? new Date(c.prochaine_expiration).toLocaleDateString('fr-FR') : null;
    return `<h3>Crédits de questions IA</h3>
      <p>Votre abonnement inclut 100 questions par mois. Au-delà, vos crédits prennent le relais : <b>${c.solde || 0} crédit${(c.solde || 0) > 1 ? 's' : ''}</b>${exp && c.solde ? `, à utiliser avant le ${exp}` : ''}.</p>
      <p class="petit">Chaque lot est valable 12 mois, non remboursable. Sans abonnement actif, les crédits sont gelés mais conservés jusqu'à leur expiration.</p>
      <div class="rangee"><button class="btn doux" data-a="credits" data-f="essentiel">Essentiel : 50 crédits — 3,90 €</button></div>
      <div class="rangee"><button class="btn" data-a="credits" data-f="confort">Confort : 150 crédits — 10,50 €</button></div>
      <div class="rangee"><button class="btn doux" data-a="credits" data-f="premium">Premium : 500 crédits — 33,90 €</button></div>`;
  }

  const OFFICIEL = [
    ['Aides : simulateur officiel de vos droits', 'https://www.mesdroitssociaux.gouv.fr/', 'Le simulateur de l’État estime les aides possibles (prime d’activité, aides au logement…). Seul l’organisme décide : je ne garantis aucun droit.'],
    ['CAF', 'https://www.caf.fr/', 'Allocations familiales, aides au logement, prime d’activité.'],
    ['Impôts', 'https://www.impots.gouv.fr/', 'Prélèvement à la source, simulateur, déclaration.'],
    ['Démarches administratives', 'https://www.service-public.fr/', 'Fiches officielles et modèles de lettres (résiliation, réclamation…).'],
    ['Santé', 'https://www.ameli.fr/', 'Remboursements, complémentaire santé solidaire.'],
    ['Difficultés avec des crédits', 'https://www.banque-france.fr/', 'Information officielle sur le surendettement.'],
  ];
  function fiches() {
    return `<section class="carte"><h2>Aides, impôts et démarches</h2><p class="petit">Liens vers les sites officiels. Je ne fais aucune démarche à votre place et je n’envoie rien sans votre accord.</p>
      <ul class="lignes">${OFFICIEL.map(([t, u, x]) => `<li><span class="lib"><a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(t)}</a><br><span class="petit">${esc(x)}</span></span></li>`).join('')}</ul>
      <details><summary>Ma protection : points à vérifier</summary><ul class="hyp"><li>Assurance habitation à jour (obligatoire pour un locataire).</li><li>Complémentaire santé : comparer avant le renouvellement.</li><li>Épargne de précaution : viser 3 mois de dépenses indispensables.</li><li>Garanties en double (assurance de carte bancaire, téléphone…) : à vérifier avant de payer deux fois.</li></ul></details>
      <details><summary>Salaire : ce que je sais et ne sais pas</summary><p class="petit">Le salaire estimé par Mes heures reste une estimation tant que la fiche de paie n’est pas reçue. Saisissez votre salaire comme rentrée quand il arrive sur le compte : c’est ce montant réel que j’utilise.</p></details></section>`;
  }
  function rapport(c) {
    const r = c.reste, m = c.mois;
    const cats = Object.entries(m.parCategorie).sort((a, b) => b[1] - a[1]).slice(0, 5);
    return `<div><h3>Mois de ${esc(new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }))}</h3><ul class="lignes">${ligne('Reçu', E(m.entrees))}${ligne('Dépensé', E(m.sorties))}${ligne('Reste disponible', E(r.reste))}${ligne('Économies réalisées (par mois)', E(c.bilan.realisees))}</ul>
      ${cats.length ? '<h3>Principales dépenses</h3><ul class="lignes">' + cats.map(([k, v]) => ligne(esc(nomCat(k)), E(v))).join('') + '</ul>' : ''}
      ${c.anomalies.length ? '<h3>Points d’attention</h3><ul class="hyp">' + c.anomalies.map((a) => `<li>${esc(a.message)}</li>`).join('') + '</ul>' : ''}
      <p class="petit">Rapport établi le ${dateFr(auj())} à partir des seules opérations enregistrées.</p><div class="rangee"><button class="btn doux" data-a="imprimer">Imprimer ou enregistrer en PDF</button></div></div>`;
  }
  function reglages() {
    const d = S.d;
    const lib = { 'compte.solde': 'Solde du compte', 'epargne.disponible': 'Épargne disponible', 'ia.consentement': 'Réponses par IA' };
    const val = (v) => (v && typeof v.oui === 'boolean' ? (v.oui ? 'Acceptées' : 'Refusées') + (v.date ? ' le ' + dateFr(v.date) : '') : v && Number.isFinite(v.montant) ? E(v.montant) + (v.date ? ' (au ' + dateFr(v.date) + ')' : '') : esc(JSON.stringify(v)));
    return `<section class="carte"><h2>Ce que je sais de vous</h2>${d.memoire.length ? '<ul class="lignes">' + d.memoire.map((x) => ligne(`${esc(lib[x.cle] || x.cle)}<br><span class="petit">${val(x.valeur)}</span>`, '', `<button class="btn mini doux" data-a="suppr" data-t="memoire" data-id="${esc(x.id)}">Oublier</button>`)).join('') + '</ul>' : '<p class="petit">Rien en mémoire.</p>'}
      <p class="petit">Je ne garde ni la conversation ni vos messages : seulement les informations que vous avez confirmées.</p></section>
      <section class="carte"><h2>Mes données</h2><div class="rangee"><button class="btn doux" data-a="exporter">Télécharger mon rapport</button><button class="btn doux" data-a="exemple">Charger un exemple fictif</button><button class="btn doux" data-a="effacerExemple">Effacer l’exemple</button></div>
      <details><summary>Effacer toutes mes données MONEY COACH</summary><p class="petit">Définitif. Vos données Mes heures (heures, paie) ne sont pas touchées.</p><form data-f="effacer" class="rangee"><input name="conf" placeholder="Tapez EFFACER" autocomplete="off" style="flex:1" aria-label="Confirmation"><button class="btn danger">Effacer</button></form></details></section>
      ${S.etat && S.etat.administrateur ? `<section class="carte"><h2>Administration de la bêta</h2><p class="petit">Accès réservé à votre compte (administrateur + double authentification), contrôlé par le serveur.</p><div class="rangee"><button class="btn danger" data-a="eteindre">Éteindre MONEY COACH</button><button class="btn doux" data-a="journal">Journal des accès</button>${S.ia ? `<button class="btn doux" data-a="${S.ia.active ? 'iaCouper' : 'iaAllumer'}">${S.ia.active ? 'Couper l’IA' : 'Allumer l’IA'}</button>` : ''}</div>
        ${S.journal ? '<ul class="lignes">' + S.journal.map((j) => ligne(`${esc(j.action)}${j.objet ? ' · ' + esc(j.objet) : ''}`, `<span class="petit">${esc(new Date(j.at).toLocaleString('fr-FR'))}</span>`)).join('') + '</ul>' : ''}</section>` : ''}`;
  }

  // Ce que je sais et ce qui manque pour des conseils précis (utilisé par Mes économies et par la conversation).
  function etatInfos(c) {
    const d = S.d, j = auj();
    const moisAvec = new Set(d.flux.filter((f) => f.statut === 'reel' && f.jour < M.moisDe(j) + '-01').map((f) => M.moisDe(f.jour))).size;
    return [
      { ok: d.recurrents.some((x) => x.type === 'revenu') || !!(S.paie && S.paie.moyenneNet), titre: 'Vos revenus réguliers (ou vos heures dans Mes heures)', pourquoi: 'pour calculer ce que vous pouvez dépenser et épargner', exemple: 'Je touche 1 580 € de salaire par mois' },
      { ok: d.recurrents.some((x) => x.type === 'charge'), titre: 'Vos charges fixes (loyer, énergie, assurances…)', pourquoi: 'pour repérer les contrats à comparer', exemple: 'Mon loyer est de 600 € par mois, le 5' },
      { ok: d.recurrents.some((x) => x.type === 'abonnement'), titre: 'Vos abonnements (téléphone, internet, vidéo…)', pourquoi: 'pour trouver ceux qui coûtent cher ou servent peu', exemple: 'Je suis abonné à Netflix pour 13,49 € par mois' },
      { ok: moisAvec >= 1, titre: 'Vos dépenses d’au moins un mois complet', pourquoi: 'pour voir où part l’argent et suivre l’évolution', exemple: null, importer: true, detail: moisAvec ? '' : 'importez le relevé du mois dernier' },
      { ok: !!(c.solde && Number.isFinite(c.solde.montant)), titre: 'Le solde actuel de votre compte', pourquoi: 'pour prévoir un éventuel découvert', exemple: 'Mon solde est de 850 €' },
      { ok: !!(c.epargne && Number.isFinite(c.epargne.montant)), titre: 'Votre épargne disponible', pourquoi: 'pour savoir si vous avez une réserve en cas de coup dur', exemple: 'J’ai 500 € d’épargne' },
      { ok: d.dettes.length > 0, facultatif: true, titre: 'Vos crédits, s’il y en a', pourquoi: 'pour calculer votre taux d’endettement et le meilleur ordre de remboursement', exemple: 'Je dois 3 000 € à Cofidis, 120 € par mois, 19,9 %' },
    ];
  }

  function vueEconomies(c) {
    const d = S.d, b = c.bilan, infos = etatInfos(c), manque = infos.filter((x) => !x.ok);
    const potentiel = c.pistes.reduce((s, p) => s + p.montant_mensuel, 0) + b.potentielles;
    let html = `<section class="carte"><h2>Mes économies</h2>
      <details${d.economies.length ? '' : ' open'}><summary>Comment ça marche ?</summary><ol class="etapes">
        <li><b>Je regarde vos chiffres.</b> Avec vos revenus, vos charges, vos abonnements et vos dépenses, je repère ce qui peut baisser.</li>
        <li><b>Je vous propose des pistes.</b> Chacune indique un montant possible par mois. Ce n’est qu’une estimation tant que rien n’est fait.</li>
        <li><b>Vous choisissez.</b> « Je le fais » ajoute la piste à votre suivi. « Non » la retire.</li>
        <li><b>Vous confirmez.</b> Quand c’est fait (contrat changé, abonnement résilié…), touchez « C’est fait » : l’économie est alors comptée comme réalisée.</li>
      </ol><p class="petit">Vous pouvez aussi noter vos propres idées d’économie en bas de page.</p></details>
      <ul class="lignes">${ligne('Possibles <span class="petit">(pistes encore à étudier)</span>', E(potentiel) + '/mois')}${ligne('Décidées <span class="petit">(vous avez dit « Je le fais »)</span>', E(b.acceptees) + '/mois')}${ligne('<b>Réalisées</b> <span class="petit">(vous avez confirmé)</span>', '<b>' + E(b.realisees) + '/mois</b>')}</ul>
      <p class="petit">${b.realisees ? 'Soit ' + E(b.realiseesParAn) + ' par an réellement économisés. Bravo.' : 'Rien de réalisé pour l’instant : commencez par une seule piste, la plus simple.'}</p></section>`;

    if (manque.length) html += `<section class="carte"><h2>Pour des pistes plus précises</h2><p class="petit">Plus je connais votre situation, plus mes pistes sont justes. Il me manque :</p><ul class="lignes">${manque.map((x) => `<li><span class="lib"><b>${esc(x.titre)}</b>${x.facultatif ? ' <span class="petit">(si vous en avez)</span>' : ''}<br><span class="petit">${esc(x.detail ? x.detail + ', ' : '')}${esc(x.pourquoi)}.</span></span>${x.importer ? '<button class="btn mini" data-onglet="argent">Importer</button>' : `<button class="btn mini doux" data-a="exemplePhrase" data-texte="${esc(x.exemple)}">Le dire</button>`}</li>`).join('')}</ul>
      <p class="petit">« Le dire » ouvre Money coach avec une phrase d’exemple à adapter avant d’envoyer. Déjà connu : ${infos.length - manque.length} sur ${infos.length}.</p></section>`;

    html += `<section class="carte"><h2>Pistes calculées pour vous</h2><p class="petit">Calculées avec vos chiffres. Les montants sont des estimations à vérifier.</p>${c.pistes.length ? '<ul class="lignes">' + c.pistes.map((p, i) => `<li><span class="lib">${esc(p.libelle)}${p.aVerifier ? '<br><span class="petit">' + esc(p.aVerifier) + '</span>' : ''}</span><span><span class="mt">${p.montant_mensuel ? E(p.montant_mensuel) + '/mois' : 'à chiffrer'}</span><br><button class="btn mini" data-a="piste" data-i="${i}" data-s="acceptee">Je le fais</button> <button class="btn mini doux" data-a="piste" data-i="${i}" data-s="refusee">Non</button></span></li>`).join('') + '</ul>' : '<p class="petit">Aucune piste pour l’instant. Ajoutez vos abonnements, vos charges régulières et un relevé pour que je les examine.</p>'}</section>`;

    // Idées par poste : les postes où vous dépensez le plus, avec des conseils concrets.
    const moy = M.moyennesParCategorie(d.flux, auj(), 3);
    const parRacine = {};
    for (const [k, v] of Object.entries(moy.nbMois ? moy.parCategorie : c.mois.parCategorie)) parRacine[M.racineCat(k)] = (parRacine[M.racineCat(k)] || 0) + v;
    const regParRacine = {};
    for (const x of d.recurrents) if (x.type !== 'revenu') regParRacine[M.racineCat(x.categorie)] = (regParRacine[M.racineCat(x.categorie)] || 0) + M.mensuel(x);
    for (const [p, v] of Object.entries(regParRacine)) parRacine[p] = Math.max(parRacine[p] || 0, v);
    const postes = Object.entries(parRacine).filter(([p]) => C.CONSEILS[p]).sort((a, b) => b[1] - a[1]).slice(0, 6);
    html += `<section class="carte"><h2>Idées par poste de dépense</h2><p class="petit">${postes.length ? 'Vos plus gros postes' + (moy.nbMois ? ' (moyenne sur ' + moy.nbMois + ' mois)' : '') + ', avec des idées concrètes. Touchez un poste pour les voir.' : 'Quand vous aurez enregistré des dépenses, vos plus gros postes apparaîtront ici avec des idées concrètes.'}</p>
      ${postes.map(([p, v]) => `<details><summary>${esc(nomCat(p))} · ${E(v)} par mois</summary><ul class="lignes">${C.CONSEILS[p].map((t, i) => `<li><span class="lib">${esc(t)}</span><button class="btn mini doux" data-a="idee" data-p="${esc(p)}" data-i="${i}">Je vais le faire</button></li>`).join('')}</ul></details>`).join('')}
      ${!postes.length ? `<details><summary>Voir des idées générales</summary><ul class="hyp">${['courses', 'energie', 'telephone_internet', 'abonnements', 'banque'].map((p) => `<li><b>${esc(nomCat(p))}</b> : ${esc(C.CONSEILS[p][0])}</li>`).join('')}</ul></details>` : ''}</section>`;

    const enCours = d.economies.filter((e) => e.statut === 'acceptee' || e.statut === 'realisee');
    html += `<section class="carte"><h2>Mon suivi</h2>${enCours.length ? `<ul class="lignes">${enCours.map((e) => ligne(`${esc(e.libelle)}<br><span class="petit">${e.statut === 'realisee' ? 'réalisée le ' + dateFr(e.constatee_le) : 'décidée : à faire, puis à confirmer'}</span>`, (e.montant_mensuel ? E(e.montant_mensuel) + '/mois' : '<span class="petit">montant à préciser</span>'),
      (e.statut === 'acceptee' ? `<button class="btn mini" data-a="realisee" data-id="${esc(e.id)}">C’est fait</button> ` : '') + `<button class="btn mini doux" data-a="suppr" data-t="economies" data-id="${esc(e.id)}" aria-label="Retirer">✕</button>`)).join('')}</ul>` : '<p class="petit">Rien pour l’instant. Choisissez une piste ou une idée ci-dessus.</p>'}
      <details><summary>Ajouter ma propre économie</summary><form data-f="economie"><label>Ce que je fais (ex. « Je prends mon café à la maison »)</label><input name="libelle" maxlength="160" required>
        <div class="grille2"><div><label>Économie estimée par mois (€)</label><input name="montant" inputmode="decimal" required></div><div><label>Où j’en suis</label><select name="statut"><option value="acceptee">Je vais le faire</option><option value="realisee">C’est déjà fait</option></select></div></div>
        <div class="rangee"><button class="btn doux">Ajouter</button></div></form></details></section>`;

    const abos = d.recurrents.filter((x) => x.type === 'abonnement');
    if (abos.length) html += `<section class="carte"><h2>Mes abonnements</h2><p class="petit">Total ${E(abos.reduce((s, a) => s + M.mensuel(a), 0))} par mois. Indiquez pour chacun s’il vous sert vraiment : ceux marqués « Inutile » deviennent des pistes de résiliation.</p><ul class="lignes">${abos.map((a) => `<li><span class="lib">${esc(a.libelle)}<br><span class="petit">${esc(nomCat(a.categorie))} · ${E(M.mensuel(a))}/mois</span></span><select data-a="utilite" data-id="${esc(a.id)}" aria-label="Utilité" style="width:auto">${[['inconnue', 'Utile ?'], ['utile', 'Utile'], ['a_verifier', 'À vérifier'], ['inutile', 'Inutile']].map(([v, l]) => `<option value="${v}"${a.utilite === v ? ' selected' : ''}>${l}</option>`).join('')}</select></li>`).join('')}</ul></section>`;
    if (c.anomalies.length) html += `<section class="carte"><h2>À vérifier</h2><p class="petit">Des opérations inhabituelles repérées dans vos relevés.</p><ul class="hyp">${c.anomalies.map((a) => `<li>${esc(a.message)}</li>`).join('')}</ul></section>`;
    html += comparateur();
    return html;
  }
  function comparateur() {
    const res = S.offres.length ? M.comparerOffres(S.offres, 12) : null;
    return `<section class="carte"><h2>Comparer des offres</h2><p class="petit">Saisissez les prix relevés sur les sites des fournisseurs. Je ne connais aucun tarif actuel : je calcule seulement le coût total sur 12 mois. Rien n’est enregistré.</p>
      ${res ? '<ul class="lignes">' + res.offres.map((o) => ligne(`${esc(o.nom)}${o.nonVerifiee ? ' <span class="badge att">source à préciser</span>' : '<br><span class="petit">' + esc(o.source) + ', relevé le ' + dateFr(o.verifieLe) + '</span>'}`, o.possible ? E(o.total) + ' / an' : esc(o.raison))).join('') + `</ul><p>${res.moinsChere ? 'Moins chère sur 12 mois : <b>' + esc(res.moinsChere.nom) + '</b>.' : ''}</p><p class="petit">${esc(res.avertissement)}</p><div class="rangee"><button class="btn mini doux" data-a="viderOffres">Vider</button></div>` : ''}
      <details><summary>Ajouter une offre</summary><form data-f="offre"><label>Nom</label><input name="nom" required maxlength="60"><div class="grille2"><div><label>Prix mensuel (€)</label><input name="prixMensuel" inputmode="decimal" required></div><div><label>Frais d’entrée (€)</label><input name="fraisInitiaux" inputmode="decimal"></div>
        <div><label>Prix promotionnel (€)</label><input name="prixPromo" inputmode="decimal"></div><div><label>Durée de la promotion (mois)</label><input name="promoMois" inputmode="numeric"></div></div>
        <label>Source (site du fournisseur)</label><input name="source" maxlength="80"><label>Relevé le</label><input name="verifieLe" type="date" max="${auj()}"><div class="rangee"><button class="btn doux">Ajouter</button></div></form></details></section>`;
  }

  // ---------- Conversation ----------
  async function dire(texte) {
    texte = String(texte || '').trim().slice(0, 500);
    if (!texte || S.iaEnCours) return;
    const avant = S.chat.slice(1).slice(-8), attendait = !!S.conv.attente;
    S.chat.push({ qui: 'moi', texte });
    const r = D.repondre(S.conv, texte, { aujourdhui: auj() });
    S.conv = r.etat;
    // Avec l'IA : « je veux me mettre à mon compte » est une conversation, pas un enregistrement (aucun chiffre donné).
    const at = S.conv.attente;
    if (iaPrete() && !attendait && at && at.manque && ['dette', 'objectif', 'recurrent'].includes(D.intention(texte)) && !/\d/.test(texte)) { S.conv = D.creer(); r.reponse = 'Je n’ai pas de règle exacte pour cette question.'; }
    if (r.action) {
      try { await executer(r.action); S.chat.push({ qui: 'coach', texte: r.reponse }); await recharger(); return; }
      catch (e) { S.chat.push({ qui: 'coach', texte: 'Je n’ai pas pu enregistrer : ' + e.message }); return afficher(); }
    }
    let rep;
    try { rep = r.demande ? (r.prefixe ? r.prefixe + '\n' : '') + repondreQuestion(r.demande) : r.reponse; } catch (e) { rep = 'Je n’ai pas pu faire ce calcul (' + e.message + ').'; }
    // L'IA répond aux questions ; enregistrer (proposition, oui/non, complément) reste géré par les règles, avec confirmation.
    if (iaPrete() && !S.conv.attente && (!attendait || r.prefixe) && !(SANS_IA.includes(D.intention(texte)) || (/^(salutation|merci)$/.test(D.intention(texte)) && texte.length < 25))) rep = await demanderIA(texte, rep, avant);
    S.chat.push({ qui: 'coach', texte: rep });
    afficher();
  }
  const SANS_IA = ['vide', 'oui', 'non', 'aide', 'oublier', 'memoire', 'detresse'];
  async function executer(a) {
    const x = a.donnees;
    if (a.type === 'flux') return api.ajouter('flux', { jour: x.jour, sens: x.sens, montant: x.montant, categorie: x.categorie || 'autre', libelle: x.libelle || '', statut: 'reel', source: 'conversation' });
    if (a.type === 'recurrent') return api.ajouter('recurrents', { libelle: x.libelle, type: x.type, montant: x.montant, frequence: x.frequence, jour: x.jour, categorie: x.categorie, source: 'conversation' });
    if (a.type === 'dette') return api.ajouter('dettes', { libelle: x.libelle, capital: x.capital, taux: x.taux, mensualite: x.mensualite, prochaine: x.jour ? prochaineDate(x.jour) : null, source: 'conversation' });
    if (a.type === 'objectif') return api.ajouter('objectifs', { libelle: x.libelle, type: x.type, cible: x.cible, echeance: x.echeance, source: 'conversation' });
    if (a.type === 'memoire') return memoriser(x.cle, { montant: x.montant, date: x.date }, 'conversation');
    throw new Error('action inconnue');
  }
  // Prochaine date (aujourd'hui exclu) tombant le jour « j » du mois ; jour 31 → dernier jour du mois.
  function prochaineDate(j) {
    const [y, m, d] = auj().split('-').map(Number);
    const fin = (yy, mm) => new Date(yy, mm, 0).getDate();
    if (d < Math.min(j, fin(y, m))) return M.iso(new Date(y, m - 1, Math.min(j, fin(y, m))));
    return M.iso(new Date(m === 12 ? y + 1 : y, m % 12, Math.min(j, fin(m === 12 ? y + 1 : y, (m % 12) + 1))));
  }
  // Dépenses d'une période, par catégorie détaillée.
  function depensesPeriode(periode) {
    const j = auj(), [y, m] = j.split('-').map(Number), flux = S.d.flux;
    if (periode === 'moyenne') {
      const r = M.moyennesParCategorie(flux, j, 3);
      if (!r.nbMois) return { vide: true, libelle: 'en moyenne par mois', raison: 'il me faut au moins un mois complet de dépenses (importez le relevé du mois dernier)' };
      return { libelle: 'en moyenne par mois (sur ' + r.nbMois + ' mois complet' + (r.nbMois > 1 ? 's' : '') + ')', par: r.parCategorie };
    }
    if (periode === 'annee') {
      const par = {};
      for (let k = 1; k <= m; k++) for (const [c, v] of Object.entries(M.resumeMois(flux, y + '-' + String(k).padStart(2, '0')).parCategorie)) par[c] = (par[c] || 0) + v;
      return { libelle: 'depuis le 1er janvier ' + y, par };
    }
    const mm = periode === 'mois_dernier' ? M.iso(new Date(y, m - 2, 1)).slice(0, 7) : M.moisDe(j);
    return { libelle: periode === 'mois_dernier' ? 'en ' + nomMois(mm) : 'ce mois-ci', par: M.resumeMois(flux, mm).parCategorie };
  }
  const somme = (par, cat) => Object.entries(par || {}).filter(([k]) => !cat || M.dansCat(k, cat)).reduce((s, [, v]) => s + v, 0);
  const pct = (a, b) => (b ? Math.round((a * 100) / b) + ' %' : '');
  function parRacines(par) { const r = {}; for (const [k, v] of Object.entries(par || {})) r[M.racineCat(k)] = (r[M.racineCat(k)] || 0) + v; return Object.entries(r).sort((a, b) => b[1] - a[1]); }

  function repondreQuestion(q) {
    const c = calculs(), d = S.d;
    const type = typeof q === 'string' ? q : q.type;
    // ---------- MES HEURES (salaire estimé, planning) et questions ouvertes ----------
    const P = S.paie && S.paie.aDesDonnees ? S.paie : null;
    const fmtH = (h) => { const t = Math.round((h || 0) * 60); return Math.floor(t / 60) + ' h' + (t % 60 ? ' ' + String(t % 60).padStart(2, '0') : ''); };
    const sansPaie = () => (S.paie === null ? 'Je n’ai pas pu lire vos données Mes heures sur ce téléphone. Ouvrez Mes heures une fois (connecté à votre compte), puis revenez ici.'
      : 'Je ne trouve aucune journée de travail dans Mes heures. Ajoutez vos heures ou votre planning dans Mes heures : je pourrai alors estimer votre paie et prévoir vos fins de mois.');
    const ligneMois = (m) => '• ' + m.nom + ' : ' + fmtH(m.heures) + ', net estimé ' + E(m.net || 0) + (m.bulletin !== null ? ' (fiche de paie : ' + E(m.bulletin) + ')' : '');
    if (type === 'source') {
      const out = ['Voici d’où viennent mes chiffres. Je n’invente rien : tout vient de ce que vous avez saisi, importé, ou de Mes heures.'];
      const rv = d.recurrents.filter((x) => x.type === 'revenu');
      const origine = { conversation: 'dit dans la conversation', manuel: 'saisi dans Mon argent', import: 'relevé importé', exemple: 'exemple' };
      if (c.sourceRev === 'mes_heures') {
        const passes = P.mois.filter((m) => m.complet && !m.vide);
        out.push('Salaire : ' + E(c.salaireMH) + ' par mois = moyenne de vos paies nettes des ' + passes.length + ' dernier(s) mois, calculées par Mes heures avec vos heures pointées et vos règles de paie :\n' + passes.map(ligneMois).join('\n'));
      }
      if (rv.length) out.push('Rentrées régulières que vous m’avez données' + (c.sourceRev === 'mes_heures' && c.salaireDeclare ? ' (la ligne de salaire, ' + E(c.salaireDeclare) + ', est remplacée par l’estimation de Mes heures, plus juste quand les heures changent)' : '') + ' :\n'
        + rv.map((x) => '• ' + x.libelle + ' (' + nomCat(x.categorie) + ') : ' + E(M.mensuel(x)) + '/mois' + (x.created_at ? ', ajoutée le ' + dateFr(String(x.created_at).slice(0, 10)) : '') + (origine[x.source] ? ', ' + origine[x.source] : '')).join('\n'));
      if (c.sourceRev === 'releves') out.push('Revenus : moyenne de vos rentrées enregistrées sur les 3 derniers mois, ' + E(c.moy.entrees) + ' par mois.');
      out.push(c.revenus ? 'Total des revenus que j’utilise : ' + E(c.revenus) + ' par mois.' : 'Je ne connais pas encore vos revenus.');
      if (c.ch.total) out.push('Charges régulières : ' + E(c.ch.total) + ' par mois (liste dans Mon argent → « Rentrées et charges régulières »).');
      out.push(c.moy.possible ? 'Dépenses courantes : moyenne de ' + E(c.moy.courantes) + ' par mois sur vos opérations des 3 derniers mois.' : 'Dépenses courantes : pas encore assez d’opérations (il faut au moins un mois complet).');
      out.push('Un chiffre est faux ? Supprimez la ligne dans « Mon argent » (touchez ✕) puis donnez-moi le bon montant.');
      return out.join('\n\n');
    }
    if (type === 'salaire') {
      if (!P) return sansPaie();
      const m = q.periode === 'mois_dernier' ? P.mois.find((x) => x.decalage === -1) : q.periode === 'mois_prochain' ? P.suivant : P.courant;
      if (m.vide) return 'Aucune journée dans Mes heures pour ' + m.nom + '.' + (P.moyenneNet ? ' Pour comparer : votre paie nette moyenne des derniers mois est de ' + E(P.moyenneNet) + '.' : '');
      const out = ['Paie de ' + m.nom + ' d’après Mes heures :',
        '• ' + fmtH(m.heures) + ' payées sur ' + m.jours + ' jour(s)' + (m.joursPrevus ? ', dont ' + m.joursPrevus + ' jour(s) encore à venir dans votre planning (' + fmtH(m.heuresPrevues) + ')' : ''),
        '• Brut estimé : ' + E(m.brut || 0),
        '• Net estimé : ' + E(m.net || 0)];
      if (m.bulletin !== null) out.push('• Net réel de votre fiche de paie : ' + E(m.bulletin));
      if (P.moyenneNet && m.decalage >= 0) out.push('Moyenne des derniers mois : ' + E(P.moyenneNet) + ' net pour ' + fmtH(P.moyenneHeures) + '.' + (m.net && P.moyenneNet ? (m.net >= P.moyenneNet ? ' Ce mois-ci s’annonce au-dessus.' : ' Ce mois-ci s’annonce en dessous : prévoyez un budget plus serré.') : ''));
      if (P.ecartBulletins !== null && Math.abs(P.ecartBulletins) >= 1000) out.push('D’après vos fiches de paie, l’estimation est en moyenne ' + (P.ecartBulletins > 0 ? 'inférieure' : 'supérieure') + ' de ' + E(Math.abs(P.ecartBulletins)) + ' au montant réel.');
      if (P.interim) out.push('En intérim : si vous avez demandé un acompte, il sera retiré de cette paie.');
      out.push('C’est une estimation : le montant exact est sur la fiche de paie. Le détail est dans Mes heures, onglet Salaire.');
      return out.join('\n');
    }
    if (type === 'planning') {
      if (!P) return sansPaie();
      if (!P.prochains.length) return 'Aucune journée prévue dans Mes heures à partir d’aujourd’hui. Ajoutez votre planning dans Mes heures (importez la photo du planning ou ajoutez les journées) : je pourrai prévoir la paie du mois.';
      return 'Vos prochaines journées dans Mes heures :\n' + P.prochains.map((s) => '• ' + dateFr(s.date) + ' : ' + s.debut + ' – ' + s.fin + (s.minutes ? ' (' + fmtH(s.minutes / 60) + ')' : '')).join('\n')
        + (P.courant && P.courant.joursPrevus ? '\nCe mois-ci, ces journées ajoutent environ ' + fmtH(P.courant.heuresPrevues) + ' à votre paie.' : '');
    }
    if (type === 'heures_pour') {
      if (!P || !P.netHoraire) return P ? 'Il me faut au moins un mois complet d’heures dans Mes heures pour connaître votre gain net par heure.' : sansPaie();
      const h = MCPaie.heuresPour(q.montant, P);
      return 'Avec votre gain moyen de ' + E(P.netHoraire) + ' net par heure (vos derniers mois dans Mes heures), il faut environ ' + fmtH(h) + ' de travail pour gagner ' + E(q.montant) + ' net, soit environ ' + Math.ceil(h / 7) + ' journées de 7 h.'
        + (P.courant && P.courant.heures ? '\nCe mois-ci, vous en êtes à ' + fmtH(P.courant.heures) + ' (planning compris), pour ' + E(P.courant.net || 0) + ' net estimés.' : '');
    }
    if (type === 'permettre') {
      const out = ['Achat envisagé : ' + E(q.montant) + '.'];
      const r = c.reste.reste;
      if (Number.isFinite(r) && d.flux.length) {
        const apres = r - q.montant;
        if (apres < 0) out.push('Ce mois-ci, c’est non : il vous reste ' + E(r) + ', il manquerait ' + E(-apres) + '.');
        else if (apres < Math.max(10000, (c.revenus || 0) * 0.1)) out.push('C’est possible mais serré : il vous reste ' + E(r) + ', il ne resterait que ' + E(apres) + ' pour finir le mois.');
        else out.push('Oui, a priori : il vous reste ' + E(r) + ' ce mois-ci, il resterait ' + E(apres) + '.');
      } else out.push('Je ne connais pas encore vos dépenses de ce mois : importez votre relevé pour une réponse sûre.');
      if (c.prev.possible && c.prev.minimum && c.prev.minimum.solde - q.montant < 0) out.push('Attention : avec cet achat, votre compte passerait sous zéro autour du ' + dateFr(c.prev.minimum.jour) + (c.prev.revenuNonCompte ? ' (prévision calculée sans votre salaire estimé de ' + E(c.prev.revenuNonCompte.montant) + ', faute de date de versement connue)' : '') + '.');
      const ce = c.revenus && c.moy.possible ? M.capaciteEpargne(c.revenus, c.ch.total + c.mens, c.moy.courantes) : null;
      if (ce && ce.possible && ce.mensuelle > 0) out.push('Autre façon : en mettant ' + E(ce.mensuelle) + ' de côté par mois, vous l’auriez en ' + Math.ceil(q.montant / ce.mensuelle) + ' mois sans toucher au budget.');
      if (P && P.netHoraire) out.push('Cela représente environ ' + fmtH(MCPaie.heuresPour(q.montant, P)) + ' de travail.');
      out.push('Évitez le paiement en plusieurs fois si le budget est serré : chaque échéance est déjà dépensée.');
      return out.join('\n');
    }
    if (type === 'delai') {
      const ce = c.revenus && c.moy.possible ? M.capaciteEpargne(c.revenus, c.ch.total + c.mens, c.moy.courantes) : null;
      if (!ce || !ce.possible) return 'Pour le dire, il me faut vos revenus et au moins un mois complet de dépenses. Demandez « Que dois-tu savoir de moi ? ».';
      if (ce.mensuelle <= 0) return 'Pour l’instant vos dépenses dépassent vos revenus : il faut d’abord dégager une marge (onglet « Mes économies »). Même 20 € par mois, ' + E(q.montant) + ' seraient atteints en ' + Math.ceil(q.montant / 2000) + ' mois.';
      const n = Math.ceil(q.montant / ce.mensuelle);
      return 'En mettant de côté ' + E(ce.mensuelle) + ' par mois (votre capacité d’épargne estimée), ' + E(q.montant) + ' seraient atteints en ' + n + ' mois.\nPour aller plus vite : chaque économie confirmée dans « Mes économies » raccourcit le délai. Dites « Je veux mettre ' + E(q.montant) + ' de côté pour … » pour suivre ce projet.';
    }
    if (type === 'transferts') {
      const j = auj(), an = q.periode === 'annee', cle = q.periode === 'mois_dernier' ? M.moisDe(M.iso(new Date(+j.slice(0, 4), +j.slice(5, 7) - 2, 15))) : M.moisDe(j);
      const ok = (x) => (an ? x.jour.slice(0, 4) === j.slice(0, 4) : M.moisDe(x.jour) === cle) && x.statut !== 'prevu' && x.statut !== 'estime';
      const l = d.flux.filter((x) => ok(x) && K.estTransfert(x.categorie)), so = (s) => l.filter((x) => x.sens === s).reduce((t, x) => t + x.montant, 0);
      const fr = d.flux.filter((x) => ok(x) && x.categorie === 'banque.frais_transfert').reduce((t, x) => t + x.montant, 0);
      const quand = an ? 'cette année' : q.periode === 'mois_dernier' ? 'en ' + nomMois(cle) : 'ce mois-ci';
      if (!l.length && !fr) return 'Je ne trouve aucun transfert entre vos comptes ' + quand + '. Quand vous importez un relevé, je les repère et je ne les compte pas comme des dépenses.';
      return 'Transferts entre vos comptes ' + quand + ' :\n• envoyés vers un autre compte : ' + E(so('sortie')) + '\n• revenus d’un autre compte : ' + E(so('entree')) + '\n• frais payés : ' + E(fr)
        + '\nSeuls les frais comptent comme une dépense : le reste est votre argent qui change de place.' + (fr ? '\nPour les éviter, regardez si un virement bancaire (IBAN) est gratuit entre vos deux comptes, plutôt qu’un rechargement par carte.' : '');
    }
    if (type === 'comparaison') {
      const j = auj(), cle = M.moisDe(j), [y, m] = cle.split('-').map(Number);
      const prec = M.moisDe(M.iso(new Date(y, m - 2, 15)));
      const a = M.resumeMois(d.flux, cle), b = M.resumeMois(d.flux, prec);
      if (!b.nb) return 'Je n’ai pas d’opérations le mois dernier pour comparer. Importez le relevé du mois dernier.';
      const jour = +j.slice(8, 10), jm = new Date(y, m, 0).getDate();
      const out = ['Mois dernier : ' + E(b.sorties) + ' dépensés, ' + E(b.entrees) + ' reçus.', 'Ce mois-ci (au ' + jour + ') : ' + E(a.sorties) + ' dépensés, ' + E(a.entrees) + ' reçus.'];
      if (jour < jm) out.push('À ce rythme, ce mois finirait vers ' + E(Math.round(a.sorties / jour * jm)) + ' de dépenses (' + (a.sorties / jour * jm > b.sorties ? 'plus' : 'moins') + ' que le mois dernier).');
      const ecarts = Object.keys({ ...a.parRacine, ...b.parRacine }).map((k) => [k, (a.parRacine[k] || 0) - (b.parRacine[k] || 0)]).filter(([, v]) => Math.abs(v) >= 1000).sort((x, z) => Math.abs(z[1]) - Math.abs(x[1])).slice(0, 4);
      if (ecarts.length) out.push('Plus grosses différences :\n' + ecarts.map(([k, v]) => '• ' + nomCat(k) + ' : ' + (v > 0 ? '+' : '−') + E(Math.abs(v))).join('\n'));
      return out.join('\n');
    }
    if (type === 'par_jour') {
      const j = auj(), a = M.resumeMois(d.flux, M.moisDe(j)), jour = +j.slice(8, 10);
      const out = [];
      if (a.nb) out.push('Ce mois-ci : ' + E(Math.round(a.sorties / jour)) + ' de dépenses par jour en moyenne (' + E(a.sorties) + ' en ' + jour + ' jours).');
      if (c.moy.possible) out.push('Sur les 3 derniers mois, dépenses courantes (hors charges fixes) : ' + E(Math.round(c.moy.courantes / 30)) + ' par jour.');
      const r = c.reste.reste, jm = new Date(+j.slice(0, 4), +j.slice(5, 7), 0).getDate();
      if (Number.isFinite(r) && d.flux.length) out.push('Pour finir le mois sans découvert, il vous reste ' + E(Math.max(0, Math.round(r / Math.max(1, jm - jour + 1)))) + ' par jour jusqu’au ' + jm + '.');
      return out.length ? out.join('\n') : 'Je n’ai pas encore de dépenses enregistrées. Importez un relevé bancaire (onglet Mon argent).';
    }
    if (type === 'point') {
      const out = ['Le point sur votre situation :'];
      if (c.revenus) out.push('• Revenus : ' + E(c.revenus) + ' par mois' + (c.sourceRev === 'mes_heures' ? ' (salaire estimé par Mes heures)' : ''));
      if (P && !P.courant.vide) out.push('• Paie de ' + P.courant.nom + ' : ' + E(P.courant.net || 0) + ' net estimés pour ' + fmtH(P.courant.heures) + (P.courant.joursPrevus ? ' (planning compris)' : ''));
      if (c.ch.total || c.mens) out.push('• Charges et crédits : ' + E(c.ch.total + c.mens) + ' par mois');
      if (c.moy.possible) out.push('• Dépenses courantes : ' + E(c.moy.courantes) + ' par mois en moyenne');
      if (d.flux.length && Number.isFinite(c.reste.reste)) out.push('• Il vous reste ' + E(c.reste.reste) + ' ce mois-ci');
      const ce = c.revenus && c.moy.possible ? M.capaciteEpargne(c.revenus, c.ch.total + c.mens, c.moy.courantes) : null;
      if (ce && ce.possible) out.push('• Capacité d’épargne : ' + E(ce.mensuelle) + ' par mois');
      if (c.prev.possible) out.push('• Prévision : ' + (c.prev.risqueDecouvert ? 'risque de découvert le ' + dateFr(c.prev.premierSousSeuil) : 'pas de découvert prévu d’ici le ' + dateFr(c.prev.au)) + (c.prev.revenuNonCompte ? ' (calculée sans votre salaire estimé de ' + E(c.prev.revenuNonCompte.montant) + ', date de versement inconnue)' : ''));
      if (d.dettes.length) out.push('• Crédits : ' + E(d.dettes.reduce((s, x) => s + (x.capital || 0), 0)) + ' restant dus');
      if (c.epargne && Number.isFinite(c.epargne.montant)) out.push('• Épargne disponible : ' + E(c.epargne.montant));
      const dm = depensesPeriode('moyenne'), dp = dm.vide ? depensesPeriode('mois') : dm, top = parRacines(dp.par).slice(0, 2);
      if (top.length) out.push('• Plus gros postes : ' + top.map(([p, v]) => nomCat(p) + ' (' + E(v) + ')').join(', '));
      if (c.pistes.length) out.push('• Piste d’économie : ' + c.pistes[0].libelle);
      if (P && P.prochains.length) out.push('• Prochain jour de travail : ' + dateFr(P.prochains[0].date) + ', ' + P.prochains[0].debut + ' – ' + P.prochains[0].fin);
      const manque = etatInfos(c).filter((x) => !x.ok && !x.facultatif);
      if (manque.length) out.push('Pour un point plus juste, il me manque : ' + manque.slice(0, 3).map((x) => x.titre.charAt(0).toLowerCase() + x.titre.slice(1)).join(' ; ') + '.');
      return out.length > 1 ? out.join('\n') : 'Je n’ai encore presque rien sur vous. Demandez « Que dois-tu savoir de moi ? » pour commencer.';
    }
    if (type === 'libre') {
      // Pas de règle exacte : on cherche le sujet le plus proche et on répond avec les chiffres qui s'y rapportent.
      const t = q.texte || '';
      const SUJETS = [
        [/(compte|argent|sous|thune|fric).*(vide|zero|rien|plus rien|a sec|manque)|toujours (a decouvert|dans le rouge|fauche)|fin de mois difficile|je suis (fauche|a sec|dans le rouge)/, 'point', 'Regardons ensemble où va l’argent.'],
        [/(gagne|revenu|salaire|paie).*(assez|suffisant|trop peu|pas assez)|assez pour vivre/, 'source', 'Voici vos revenus face à vos dépenses.'],
        [/(salaire|paie|paye|heures|planning|travail|mission|agence)/, 'salaire', null],
        [/(depense|achat|acheter|claque|sortie d argent)/, 'top', null],
        [/(epargn|cote|livret|reserve)/, 'capacite', null],
        [/(abonnement|forfait|netflix|spotify)/, 'abonnements', null],
        [/(credit|dette|pret|rembours)/, 'dettes', null],
        [/(econom|moins depenser|reduire)/, 'economies', null],
        [/(decouvert|rouge|negatif|fin du mois)/, 'prevision', null],
        [/(budget|situation|bilan|ou j en suis|ca va)/, 'point', null],
      ];
      for (const [re, ty, intro] of SUJETS) if (re.test(t)) {
        let rep = repondreQuestion({ type: ty, periode: 'mois' });
        if (ty === 'source' && c.revenus && (c.ch.total || c.moy.possible)) {
          const dep = c.ch.total + c.mens + (c.moy.possible ? c.moy.courantes : 0);
          rep = 'Revenus ' + E(c.revenus) + ' par mois, dépenses connues ' + E(dep) + ' par mois : ' + (c.revenus >= dep ? 'il reste ' + E(c.revenus - dep) + ', donc oui pour l’instant, mais gardez une marge.' : 'il manque ' + E(dep - c.revenus) + ' chaque mois : il faut réduire les dépenses ou augmenter les rentrées (aides, heures en plus).') + '\n\n' + rep;
        }
        return (intro ? intro + '\n' : 'Je réponds avec ce qui se rapproche le plus de votre question :\n') + rep;
      }
      return 'Je n’ai pas de réponse exacte à cette question. Je fonctionne avec des règles et vos chiffres, pas avec une intelligence artificielle. Essayez par exemple :\n• « Fais le point »\n• « D’où viennent tes chiffres ? »\n• « Combien je vais toucher ce mois-ci ? »\n• « Est-ce que je peux acheter un téléphone à 300 € ? »\n• « Combien je dépense par jour ? »\n• « C’est quoi un acompte ? »\nTapez « aide » pour tout voir.';
    }
    if (type === 'reste') {
      const r = c.reste;
      return 'Il vous reste ' + E(r.reste) + ' ce mois-ci.\n' + r.hypotheses.join('\n')
        + (!d.flux.length ? '\nAttention : aucune opération enregistrée, ce chiffre est donc incomplet.' : !r.recu ? '\nAucune rentrée d’argent n’est enregistrée ce mois-ci : si votre salaire est arrivé, dites-le-moi (« J’ai reçu 1 450 € de salaire »).' : '');
    }
    if (type === 'prevision') {
      const p = c.prev;
      if (!p.possible) return p.raison + ' Par exemple : « Mon solde est de 850 € ».';
      return (p.risqueDecouvert ? 'Risque de découvert le ' + dateFr(p.premierSousSeuil) + (p.revenuNonCompte ? ' — mais ce calcul ne compte pas votre salaire estimé d’après Mes heures (' + E(p.revenuNonCompte.montant) + '), faute de date de versement connue : s’il arrive avant cette date, ce risque peut disparaître. ' : '. ') : 'Pas de découvert prévu d’ici le ' + dateFr(p.au) + '. ')
        + 'Point le plus bas : ' + E(p.minimum.solde) + ' le ' + dateFr(p.minimum.jour) + '. Fiabilité : ' + p.fiabilite + '.\n' + p.hypotheses.join('\n');
    }
    if (type === 'sante') {
      const s = c.sante;
      return s.dimensions.map((x) => '• ' + x.nom + ' : ' + (x.note === null ? 'non évalué' : { solide: 'solide', fragile: 'fragile', a_renforcer: 'à renforcer' }[x.niveau]) + '. ' + x.explication).join('\n') + '\n' + s.message;
    }
    if (type === 'economies') {
      const out = [];
      const dm = depensesPeriode('moyenne'), dp = dm.vide ? depensesPeriode('mois') : dm;
      const top = parRacines(dp.par).slice(0, 3);
      if (top.length) out.push('Vos plus gros postes de dépense ' + dp.libelle + ' :\n' + top.map(([p, v]) => '• ' + nomCat(p) + ' : ' + E(v)).join('\n'));
      if (c.pistes.length) out.push(c.pistes.length + ' piste(s) calculée(s) avec vos chiffres' + (c.pistes.some((p) => p.montant_mensuel) ? ', jusqu’à ' + E(c.pistes.reduce((s, p) => s + p.montant_mensuel, 0)) + ' par mois si tout était fait' : '') + ' :\n' + c.pistes.slice(0, 5).map((p) => '• ' + p.libelle).join('\n'));
      const idee = top.find(([p]) => C.CONSEILS[p]);
      if (idee) out.push('Une idée pour « ' + nomCat(idee[0]) + ' » : ' + C.CONSEILS[idee[0]][0]);
      out.push('Ma méthode :\n1. Repérer les gros postes (demandez « Où part mon argent ? »).\n2. Commencer par ce qui ne demande qu’un effort une seule fois : résilier un abonnement inutile, comparer une assurance ou un forfait.\n3. Fixer un plafond aux postes qui dérapent (courses, restaurant).\n4. Confirmer chaque économie faite dans « Mes économies ».');
      const manque = etatInfos(c).filter((x) => !x.ok && !x.facultatif);
      if (manque.length) out.push('Pour aller plus loin, il me manque : ' + manque.slice(0, 3).map((x) => x.titre.charAt(0).toLowerCase() + x.titre.slice(1)).join(' ; ') + '. Demandez « Que dois-tu savoir de moi ? » pour la liste complète.');
      out.push('Tout le détail est dans l’onglet « Mes économies ».');
      return out.join('\n\n');
    }
    if (type === 'memoire') {
      const m = d.memoire;
      return m.some((x) => x.cle !== 'ia.consentement') ? 'Voici ce que je sais :\n' + m.filter((x) => x.cle !== 'ia.consentement').map((x) => '• ' + ({ 'compte.solde': 'Solde du compte', 'epargne.disponible': 'Épargne disponible' }[x.cle] || x.cle) + ' : ' + (x.valeur && Number.isFinite(x.valeur.montant) ? E(x.valeur.montant) : JSON.stringify(x.valeur))).join('\n') + '\nVous pouvez tout voir et oublier dans « Ce que je sais de vous », plus bas.'
        : 'Je n’ai rien en mémoire sur vous, à part vos opérations enregistrées.';
    }
    if (type === 'besoin_infos') {
      const infos = etatInfos(c), manque = infos.filter((x) => !x.ok);
      const intro = q.sujet === 'economies' ? 'Pour vous aider à faire des économies, voici ce qui compte' : 'Pour vous répondre précisément, voici ce que j’utilise';
      return intro + ' :\n' + infos.map((x) => (x.ok ? '✓ ' : '✗ ') + x.titre + (x.ok ? '' : ' : ' + x.pourquoi + (x.exemple ? '. Dites par exemple « ' + x.exemple + ' »' : '. Le plus simple : importer un relevé (onglet Mon argent, « Importer un relevé bancaire »)'))).join('\n')
        + '\n\n' + (manque.length ? 'Je connais ' + (infos.length - manque.length) + ' élément(s) sur ' + infos.length + '. Donnez-les dans l’ordre que vous voulez, une phrase à la fois.' : 'Je connais l’essentiel. Pensez à mettre à jour votre solde de temps en temps.')
        + '\nJe ne demande jamais vos identifiants bancaires ni votre numéro de carte.';
    }
    if (type === 'depenses') {
      const dp = depensesPeriode(q.periode);
      if (dp.vide) return 'Je ne peux pas calculer une moyenne : ' + dp.raison + '.';
      const tout = somme(dp.par);
      if (!q.categorie) return 'Vous avez dépensé ' + E(tout) + ' ' + dp.libelle + '.' + (tout ? '\n' + parRacines(dp.par).slice(0, 6).map(([p, v]) => '• ' + nomCat(p) + ' : ' + E(v)).join('\n') : '') + (!d.flux.length ? '\nAucune opération enregistrée pour l’instant.' : '');
      const total = somme(dp.par, q.categorie);
      const sous = Object.entries(dp.par).filter(([k]) => M.dansCat(k, q.categorie) && k !== q.categorie);
      const reg = d.recurrents.filter((x) => x.type !== 'revenu' && M.dansCat(x.categorie, q.categorie));
      return (total ? 'Dépenses « ' + nomCat(q.categorie) + ' » ' + dp.libelle + ' : ' + E(total) + (tout ? ' (' + pct(total, tout) + ' de vos dépenses)' : '') + '.' : 'Je ne trouve aucune dépense « ' + nomCat(q.categorie) + ' » ' + dp.libelle + ' dans vos opérations enregistrées.')
        + (sous.length > 1 ? '\n' + sous.sort((a, b) => b[1] - a[1]).map(([k, v]) => '• ' + K.nom(k, true) + ' : ' + E(v)).join('\n') : '')
        + (reg.length ? '\nRégulier dans cette catégorie : ' + reg.map((x) => x.libelle + ' ' + E(M.mensuel(x)) + '/mois').join(', ') + '.' : '');
    }
    if (type === 'top') {
      let dp = depensesPeriode(q.periode === 'mois' ? 'moyenne' : q.periode);
      if (dp.vide) dp = depensesPeriode('mois');
      const tout = somme(dp.par);
      if (!tout) return 'Je n’ai pas encore de dépenses enregistrées pour le dire. Importez un relevé bancaire (onglet Mon argent) ou notez vos dépenses (« J’ai dépensé 65 € au supermarché hier »).';
      const top = parRacines(dp.par);
      const transf = M.resumeMois(d.flux, q.periode === 'mois_dernier' ? M.moisDe(M.iso(new Date(+auj().slice(0, 4), +auj().slice(5, 7) - 2, 15))) : M.moisDe(auj())).transferts.sortis;
      const noteTransf = transf >= tout * 0.15 ? '\nÀ savoir : ' + E(transf) + ' sont partis vers un autre compte à vous. Je ne les compte pas comme des dépenses, mais je ne vois pas ce qui est dépensé là-bas : importez aussi le relevé de ce compte pour un tableau complet.' : '';
      return noteTransf.replace(/^\n/, '') + (noteTransf ? '\n\n' : '') + 'Où part votre argent ' + dp.libelle + ' (' + E(tout) + ' au total) :\n' + top.slice(0, 6).map(([p, v]) => '• ' + nomCat(p) + ' : ' + E(v) + ' (' + pct(v, tout) + ')').join('\n')
        + (top.length > 6 ? '\n• autres : ' + E(top.slice(6).reduce((s, [, v]) => s + v, 0)) : '') + '\nDemandez par exemple « Comment dépenser moins en ' + nomCat(top[0][0]).toLowerCase() + ' ? » pour des idées.';
    }
    if (type === 'abonnements') {
      const ab = d.recurrents.filter((x) => x.type === 'abonnement');
      if (!ab.length) return 'Je ne connais aucun abonnement. Dites-les-moi un par un : « Je suis abonné à Netflix pour 13,49 € par mois », « Mon forfait mobile coûte 15 € par mois ».';
      const tot = ab.reduce((s, x) => s + M.mensuel(x), 0), inut = ab.filter((x) => x.utilite === 'inutile');
      return ab.length + ' abonnement(s), ' + E(tot) + ' par mois (' + E(tot * 12) + ' par an) :\n' + ab.slice().sort((a, b) => M.mensuel(b) - M.mensuel(a)).map((x) => '• ' + x.libelle + ' : ' + E(M.mensuel(x)) + '/mois' + (x.utilite === 'inutile' ? ' (marqué inutile)' : '')).join('\n')
        + (inut.length ? '\nRésilier ceux marqués inutiles économiserait ' + E(inut.reduce((s, x) => s + M.mensuel(x), 0)) + ' par mois.' : '\nDans « Mes économies », indiquez lesquels vous servent vraiment.');
    }
    if (type === 'revenus') {
      const rv = d.recurrents.filter((x) => x.type === 'revenu');
      if (c.sourceRev === 'mes_heures') return 'Revenus utilisés : ' + E(c.revenus) + ' par mois.\n• Salaire estimé par Mes heures : ' + E(c.salaireMH) + ' (moyenne des derniers mois)'
        + rv.filter((x) => M.racineCat(x.categorie) !== 'salaire').map((x) => '\n• ' + x.libelle + ' (' + nomCat(x.categorie) + ') : ' + E(M.mensuel(x)) + '/mois').join('')
        + '\nReçu ce mois-ci (enregistré) : ' + E(c.mois.entrees) + '.\nDemandez « Combien je vais toucher ce mois-ci ? » pour le détail de la paie.';
      return (rv.length ? 'Revenus réguliers : ' + E(c.ch.revenus) + ' par mois.\n' + rv.map((x) => '• ' + x.libelle + ' (' + nomCat(x.categorie) + ') : ' + E(M.mensuel(x)) + '/mois').join('\n') : 'Je ne connais pas encore vos revenus réguliers. Dites par exemple : « Je touche 1 580 € de salaire par mois ».')
        + '\nReçu ce mois-ci (enregistré) : ' + E(c.mois.entrees) + '.';
    }
    if (type === 'dettes') {
      if (!d.dettes.length) return 'Je ne connais aucun crédit. S’il y en a, dites par exemple : « Je dois 3 000 € à Cofidis, 120 € par mois, 19,9 % ».';
      const cap = d.dettes.reduce((s, x) => s + (x.capital || 0), 0);
      return 'Vous devez ' + E(cap) + ' au total, ' + E(c.mens) + ' de mensualités par mois.\n' + d.dettes.map((x) => { const a = M.amortissement(x.capital, x.taux, x.mensualite); return '• ' + x.libelle + ' : ' + E(x.capital) + (a.possible && a.mois ? ', fini dans ' + a.mois + ' mois' : ''); }).join('\n')
        + (c.revenus ? '\nTaux d’endettement : ' + String(M.tauxEndettement(c.mens, c.revenus).pourcentage).replace('.', ',') + ' %.' : '') + (d.dettes.length >= 2 ? '\nLa carte « Crédits et dettes » compare les méthodes avalanche et boule de neige.' : '');
    }
    if (type === 'capacite') {
      if (!c.revenus) return 'Pour calculer ce que vous pouvez mettre de côté, il me faut vos revenus réguliers (« Je touche 1 580 € de salaire par mois »).';
      if (!c.moy.possible) return 'Revenus connus : ' + E(c.revenus) + ' par mois ; charges et crédits : ' + E(c.ch.total + c.mens) + '. Il me manque vos dépenses courantes d’au moins un mois complet : importez le relevé du mois dernier et je calculerai votre capacité d’épargne.';
      const ce = M.capaciteEpargne(c.revenus, c.ch.total + c.mens, c.moy.courantes);
      if (!ce.possible) return ce.raison || 'Calcul impossible pour l’instant.';
      return 'Capacité d’épargne estimée : ' + E(ce.mensuelle) + ' par mois (' + String(ce.pourcentage).replace('.', ',') + ' % de vos revenus).\nCalcul : revenus ' + E(c.revenus) + ' − charges et crédits ' + E(c.ch.total + c.mens) + ' − dépenses courantes moyennes ' + E(c.moy.courantes) + '.'
        + (ce.mensuelle > 0 ? '\nAstuce : programmez un virement automatique vers un livret le jour de la paie, d’un montant un peu inférieur.' : '\nVos dépenses dépassent vos revenus : regardez « Où part mon argent ? » et l’onglet « Mes économies ».');
    }
    if (type === 'conseil') {
      const p = q.categorie;
      let dp = depensesPeriode('moyenne');
      if (dp.vide) dp = depensesPeriode('mois');
      const v = somme(dp.par, p);
      const reg = d.recurrents.filter((x) => x.type !== 'revenu' && M.dansCat(x.categorie, p));
      const conseils = C.CONSEILS[p] || [];
      const piste = c.pistes.filter((x) => String(x.code || '').endsWith('_' + p) || reg.some((r) => r.id === x.recurrent_id));
      return (v ? 'Vous dépensez ' + E(v) + ' ' + dp.libelle + ' en « ' + nomCat(p) + ' ».' : reg.length ? '« ' + nomCat(p) + ' » : ' + reg.map((x) => x.libelle + ' ' + E(M.mensuel(x)) + '/mois').join(', ') + '.' : 'Je n’ai pas encore de dépense « ' + nomCat(p) + ' » enregistrée.')
        + (conseils.length ? '\nIdées :\n' + conseils.map((t) => '• ' + t).join('\n') : '\nJe n’ai pas d’idée particulière pour ce poste.')
        + (piste.length ? '\nPiste calculée : ' + piste.map((x) => x.libelle).join(' ; ') + '.' : '')
        + '\nDans « Mes économies », touchez « Je vais le faire » sur une idée pour la suivre.';
    }
    return 'Je n’ai pas de réponse chiffrée à cette question.';
  }

  // ---------- Exemple fictif (isolé : marqué « exemple », effaçable d'un coup) ----------
  async function chargerExemple() {
    const j = auj(), m = (k, jour) => { const [y, mo] = j.split('-').map(Number); const d = new Date(y, mo - 1 - k, Math.min(jour, 28)); return M.iso(d); };
    const flux = [];
    for (let k = 0; k <= 3; k++) flux.push(
      { jour: m(k, 2), sens: 'entree', montant: 145000, categorie: 'salaire', libelle: 'Salaire (exemple)' },
      { jour: m(k, 5), sens: 'sortie', montant: 60000, categorie: 'logement', libelle: 'Loyer (exemple)' },
      { jour: m(k, 8), sens: 'sortie', montant: 8200 + k * 700, categorie: 'courses.grande_surface', libelle: 'Supermarché (exemple)' },
      { jour: m(k, 9), sens: 'sortie', montant: 1850, categorie: 'courses.boulangerie', libelle: 'Boulangerie (exemple)' },
      { jour: m(k, 12), sens: 'sortie', montant: 2400, categorie: 'courses.boucherie', libelle: 'Boucherie (exemple)' },
      { jour: m(k, 15), sens: 'sortie', montant: 6000, categorie: 'transport.carburant', libelle: 'Carburant (exemple)' },
      { jour: m(k, 20), sens: 'sortie', montant: 2500, categorie: 'loisirs', libelle: 'Cinéma (exemple)' });
    await api.ajouterPlusieurs('flux', flux.filter((f) => f.jour <= j).map((f) => ({ ...f, statut: 'reel', source: 'exemple', essai: true })));
    await api.ajouterPlusieurs('recurrents', [
      { libelle: 'Loyer (exemple)', type: 'charge', montant: 60000, jour: 5, categorie: 'logement.loyer' },
      { libelle: 'Électricité (exemple)', type: 'charge', montant: 6500, jour: 12, categorie: 'energie.electricite' },
      { libelle: 'Forfait mobile (exemple)', type: 'abonnement', montant: 1999, jour: 7, categorie: 'telephone_internet.mobile' },
      { libelle: 'Box internet (exemple)', type: 'abonnement', montant: 3999, jour: 7, categorie: 'telephone_internet.internet' },
      { libelle: 'Netflix (exemple)', type: 'abonnement', montant: 1349, jour: 18, categorie: 'abonnements.video' },
      { libelle: 'Disney+ (exemple)', type: 'abonnement', montant: 999, jour: 22, categorie: 'abonnements.video' },
      { libelle: 'Salaire (exemple)', type: 'revenu', montant: 145000, jour: 2, categorie: 'salaire.salaire' },
      { libelle: 'CAF (exemple)', type: 'revenu', montant: 12000, jour: 5, categorie: 'aides.caf' },
    ].map((r) => ({ ...r, frequence: 'mensuel', source: 'exemple', essai: true })));
    await api.ajouterPlusieurs('dettes', [
      { libelle: 'Crédit conso (exemple)', capital: 300000, taux: 19.9, mensualite: 12000, prochaine: prochaineDate(10) },
      { libelle: 'Prêt auto (exemple)', capital: 450000, taux: 4.5, mensualite: 18000, prochaine: prochaineDate(25) },
    ].map((x) => ({ ...x, source: 'exemple', essai: true })));
    await api.ajouter('objectifs', { libelle: 'Vacances (exemple)', type: 'projet', cible: 100000, deja: 20000, echeance: M.ajouterJours(j, 200), source: 'exemple', essai: true });
  }

  // ---------- Événements ----------
  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-a], [data-onglet]');
    if (!b || S.occupe || b.tagName === 'SELECT' || (b.tagName === 'INPUT' && b.type === 'file')) return;
    if (b.dataset.onglet) { S.onglet = b.dataset.onglet; afficher(); window.scrollTo(0, 0); return; }
    const a = b.dataset.a;
    S.occupe = true;
    try {
      if (a === 'reessayer') { S.vue = 'chargement'; afficher(); await demarrer(); }
      else if (a === 'allumer') { S.etat = await api.activer(true); toast('MONEY COACH est allumé, pour vous seul.'); await entrer(); }
      else if (a === 'eteindre') { if (confirm('Éteindre MONEY COACH ? Vos données sont conservées ; personne ne pourra plus y accéder tant qu’il est éteint.')) { S.etat = await api.activer(false); S.vue = 'ferme'; afficher(); } }
      else if (a === 'journal') { S.journal = await api.journal(); afficher(); }
      else if (a === 'iaAllumer') { if (confirm('Allumer l’IA ? Chaque réponse est facturée par Anthropic sur votre compte (moins d’un centime), dans la limite du plafond mensuel.')) { S.ia = await api.iaRegler(true); afficher(); } }
      else if (a === 'iaCouper') { S.ia = await api.iaRegler(false); afficher(); toast('IA coupée : le coach répond avec ses règles.'); }
      else if (a === 'iaOui' || a === 'iaNon') { await memoriser('ia.consentement', { oui: a === 'iaOui', date: auj() }); await recharger(); }
      else if (a === 'souscrire' || a === 'gererAbo') {
        const r = await api.paiement(a === 'souscrire' ? 'souscrire' : 'gerer');
        if (r.url) location.assign(r.url); else toast(REFUS_PAIEMENT[r.refus] || 'Paiement indisponible pour le moment. Réessayez plus tard.', true);
      }
      else if (a === 'credits') {
        const r = await api.paiement('credits', b.dataset.f);
        if (r.url) location.assign(r.url); else toast(REFUS_PAIEMENT[r.refus] || 'Paiement indisponible pour le moment. Réessayez plus tard.', true);
      }
      else if (a === 'licence-recevoir') {
        S.licences = S.licences || {}; S.licences.provisoire = await api.licenceProvisoire(); afficher();
        if (S.licences.provisoire) toast('Voici votre licence provisoire : copiez le numéro, puis activez-le.'); else toast('Licence indisponible pour le moment. Réessayez plus tard.', true);
      }
      else if (a === 'licence-activer') {
        const champ = document.getElementById('num-licence'), numero = champ ? champ.value.trim() : '';
        if (!numero) { toast('Collez d’abord votre numéro de licence.', true); return; }
        const r = await api.licenceActiver(numero);
        if (r && r.ok) { toast(r.type === 'provisoire' ? 'Licence activée : votre essai de 7 jours commence maintenant.' : 'Licence définitive activée. Bienvenue !'); await entrer(); }
        else toast(r && r.refus === 'LICENCE_EXPIREE' ? 'Cette licence provisoire est expirée.' : 'Ce numéro ne correspond à aucune de vos licences. Vérifiez-le et réessayez.', true);
      }
      else if (a === 'dire') await dire(b.dataset.texte);
      else if (a === 'suppr') { if (confirm('Supprimer cet élément ?')) { await api.supprimer(b.dataset.t, b.dataset.id); await recharger(); toast('Supprimé.'); } }
      else if (a === 'piste') {
        const p = calculs().pistes[Number(b.dataset.i)];
        if (p) { await api.ajouter('economies', { libelle: p.libelle, montant_mensuel: p.montant_mensuel, statut: b.dataset.s, origine: p.code, recurrent_id: p.recurrent_id || null }); await recharger(); }
      }
      else if (a === 'realisee') { await api.modifier('economies', b.dataset.id, { statut: 'realisee', constatee_le: auj() }); await recharger(); toast('Bravo : économie constatée.'); }
      else if (a === 'verser') {
        const o = S.d.objectifs.find((x) => x.id === b.dataset.id);
        const v = M.centimes(prompt('Montant mis de côté pour « ' + (o ? o.libelle : '') + ' » (€) :') || '');
        if (o && v > 0) { await api.modifier('objectifs', o.id, { deja: (o.deja || 0) + v }); await recharger(); }
      }
      else if (a === 'exporter') {
        // Rapport lisible (décision de Willy du 30/12/2026) : une page claire en français, jamais du code brut.
        const data = await api.exporter();
        const html = window.rapportDonnees(data, { E, esc, nomCat, auj: auj() });
        const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
        const l = document.createElement('a'); l.href = url; l.download = 'money-coach-rapport-' + auj() + '.html'; document.body.appendChild(l); l.click(); l.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        toast('Rapport téléchargé : ouvrez-le dans le navigateur, tout y est écrit clairement.');
      }
      else if (a === 'exemple') { if (confirm('Ajouter des données d’exemple fictives (marquées « exemple ») ? Elles s’effacent d’un clic.')) { await chargerExemple(); await recharger(); toast('Exemple chargé.'); } }
      else if (a === 'effacerExemple') { const r = await api.effacer(null, true); await recharger(); toast(r.lignes_effacees + ' éléments d’exemple effacés.'); }
      else if (a === 'importer') {
        const n = S.importe.operations.filter((o) => o.garder).map((o) => ({ jour: o.jour, sens: o.sens, montant: o.montant, libelle: String(o.libelle || '').slice(0, 120), categorie: o.categorie || 'autre', statut: 'reel', source: 'import' }));
        if (!n.length) throw new Error('Aucune ligne cochée.');
        if (confirm('Enregistrer ' + n.length + ' opérations ?')) {
          for (let i = 0; i < n.length; i += 200) await api.ajouterPlusieurs('flux', n.slice(i, i + 200));
          S.importe = null; await recharger(); toast(n.length + ' opérations importées.');
        }
      }
      else if (a === 'impTout') { for (const o of S.importe.operations) o.garder = b.dataset.v === '1'; afficher(); }
      else if (a === 'convertirBudget') {
        const bu = S.d.budgets.find((x) => x.id === b.dataset.id);
        if (bu && confirm('Créer un revenu régulier « ' + nomCat(bu.categorie) + ' » de ' + E(bu.plafond) + ' par mois, puis retirer ce plafond ?')) {
          await api.ajouter('recurrents', { libelle: K.nom(bu.categorie, true), type: 'revenu', montant: bu.plafond, frequence: 'mensuel', jour: null, categorie: bu.categorie, source: 'manuel' });
          await api.supprimer('budgets', bu.id); await recharger(); toast('Transformé en revenu régulier.');
        }
      }
      else if (a === 'exemplePhrase') { S.onglet = 'coach'; afficher(); window.scrollTo(0, 0); const i = $('#main input[name=texte]'); if (i) { i.value = b.dataset.texte || ''; i.focus(); } }
      else if (a === 'idee') {
        const t = (C.CONSEILS[b.dataset.p] || [])[Number(b.dataset.i)];
        const v = t ? prompt('« ' + t + ' »\nCombien pensez-vous économiser par mois (en €) ? Laissez vide si vous ne savez pas.', '') : null;
        if (t && v !== null) {
          const mt = v.trim() ? M.centimes(v) : 0;
          if (!(mt >= 0)) throw new Error('Montant illisible.');
          await api.ajouter('economies', { libelle: (nomCat(b.dataset.p) + ' : ' + t).slice(0, 160), montant_mensuel: mt, statut: 'acceptee', origine: ('idee_' + b.dataset.p + '_' + b.dataset.i).slice(0, 60) });
          await recharger(); toast('Ajouté à votre suivi.');
        }
      }
      else if (a === 'annulerImport') { S.importe = null; afficher(); }
      else if (a === 'viderOffres') { S.offres = []; afficher(); }
      else if (a === 'rapport') { S.rapport = !S.rapport; afficher(); }
      else if (a === 'imprimer') window.print();
    } catch (e) { toast(e.message || String(e), true); }
    finally { S.occupe = false; }
  });

  document.addEventListener('change', async (ev) => {
    const el = ev.target;
    if (el.dataset.a === 'utilite') {
      try { await api.modifier('recurrents', el.dataset.id, { utilite: el.value }); await recharger(); } catch (e) { toast(e.message, true); }
    }
    if (el.dataset.a === 'releve' && el.files && el.files[0]) {
      if (S.occupe) return;
      S.occupe = true;
      try { await lireReleve(el.files[0]); } catch (e) { S.importProgres = ''; S.importe = { ok: false, raison: e.message || String(e) }; afficher(); }
      finally { S.occupe = false; }
      return;
    }
    if (S.importe && S.importe.operations && el.dataset.i !== undefined && /^imp/.test(el.dataset.a || '')) {
      const o = S.importe.operations[Number(el.dataset.i)];
      if (!o) return;
      if (el.dataset.a === 'impSel') { o.garder = el.checked; afficher(); }
      if (el.dataset.a === 'impCat') { o.categorie = el.value; afficher(); }
      if (el.dataset.a === 'impSens') {
        o.sens = el.value; o.sensDeduit = false;
        if (K.estRevenu(o.categorie) !== (o.sens === 'entree')) o.categorie = D.categorie(o.libelle, o.sens) || (o.sens === 'entree' ? 'autres_revenus' : 'autre');
        afficher();
      }
    }
    if (el.dataset.a === 'typeRecurrent') {
      const sel = el.form.querySelector('[data-role=catRecurrent]');
      if (sel) sel.innerHTML = el.value === 'revenu' ? optionsCat('salaire.salaire', 'revenus') : optionsCat(el.value === 'abonnement' ? 'telephone_internet.mobile' : 'logement.loyer', 'depenses');
    }
  });

  document.addEventListener('submit', async (ev) => {
    const f = ev.target.closest('form[data-f]');
    if (!f) return;
    ev.preventDefault();
    if (S.occupe) return;
    const v = Object.fromEntries(new FormData(f).entries());
    S.occupe = true;
    try {
      if (f.dataset.f === 'code') { await api.validerCode(v.code); await entrer(); }
      else if (f.dataset.f === 'chat') { S.occupe = false; await dire(v.texte); const i = $('#main input[name=texte]'); if (i) i.focus(); }
      else if (f.dataset.f === 'solde') {
        const t = String(v.montant).trim(), neg = /^-/.test(t), c = M.centimes(t.replace(/^[-+]/, ''));
        if (!Number.isFinite(c)) throw new Error('Montant illisible.');
        await memoriser('compte.solde', { montant: neg ? -c : c, date: auj() }); await recharger(); toast('Solde mis à jour.');
      }
      else if (f.dataset.f === 'budget') {
        const p = M.centimes(v.plafond); if (!(p >= 0)) throw new Error('Plafond illisible.');
        if (!K.existe(v.categorie) || K.estRevenu(v.categorie)) throw new Error('Un plafond se fixe sur une catégorie de dépense.');
        const mois = M.moisDe(auj()) + '-01';
        const ex = S.d.budgets.find((b) => b.mois === mois && b.categorie === v.categorie);
        if (ex) await api.modifier('budgets', ex.id, { plafond: p }); else await api.ajouter('budgets', { mois, categorie: v.categorie, plafond: p });
        await recharger(); toast('Plafond enregistré pour ce mois.');
      }
      else if (f.dataset.f === 'flux') {
        const m = M.centimes(v.montant); if (!(m > 0)) throw new Error('Montant illisible.');
        if (!K.existe(v.categorie) || K.estRevenu(v.categorie) !== (v.sens === 'entree')) throw new Error(v.sens === 'entree' ? 'Pour une rentrée, choisissez une catégorie de revenu (Salaire, Aides…).' : 'Pour une dépense, choisissez une catégorie de dépense.');
        if (v.jour > auj()) throw new Error('La date est dans le futur.');
        await api.ajouter('flux', { sens: v.sens, montant: m, jour: v.jour, categorie: v.categorie, libelle: String(v.libelle || '').slice(0, 120), statut: v.statut === 'estime' ? 'estime' : 'reel', source: 'manuel' });
        await recharger(); toast('Opération ajoutée.');
      }
      else if (f.dataset.f === 'recurrent') {
        const m = M.centimes(v.montant); if (!(m > 0)) throw new Error('Montant illisible.');
        if (!['revenu', 'charge', 'abonnement'].includes(v.type) || !['mensuel', 'hebdomadaire', 'trimestriel', 'annuel'].includes(v.frequence)) throw new Error('Choix invalide.');
        if (!K.existe(v.categorie) || K.estRevenu(v.categorie) !== (v.type === 'revenu')) throw new Error(v.type === 'revenu' ? 'Choisissez une catégorie de revenu.' : 'Choisissez une catégorie de dépense.');
        const jour = String(v.jour || '').trim() ? parseInt(v.jour, 10) : null;
        if (jour !== null && !(jour >= 1 && jour <= 31)) throw new Error('Le jour doit être entre 1 et 31.');
        const libelle = (String(v.libelle || '').trim() || K.nom(v.categorie, true)).slice(0, 120);
        await api.ajouter('recurrents', { libelle, type: v.type, montant: m, frequence: v.frequence, jour, categorie: v.categorie, source: 'manuel' });
        await recharger(); toast('« ' + libelle + ' » ajouté.');
      }
      else if (f.dataset.f === 'economie') {
        const m = M.centimes(v.montant); if (!(m >= 0)) throw new Error('Montant illisible.');
        const realisee = v.statut === 'realisee';
        await api.ajouter('economies', { libelle: String(v.libelle).trim().slice(0, 160), montant_mensuel: m, statut: realisee ? 'realisee' : 'acceptee', constatee_le: realisee ? auj() : null, origine: 'perso' });
        await recharger(); toast('Économie ajoutée.');
      }
      else if (f.dataset.f === 'strategie') { S.budgetDettes = v.budget; afficher(); }
      else if (f.dataset.f === 'offre') {
        const pm = M.centimes(v.prixMensuel); if (!(pm >= 0)) throw new Error('Prix mensuel illisible.');
        S.offres.push({ nom: String(v.nom).slice(0, 60), prixMensuel: pm, fraisInitiaux: M.centimes(v.fraisInitiaux) || 0, prixPromo: v.prixPromo ? M.centimes(v.prixPromo) : undefined,
          promoMois: Math.max(0, Math.min(12, parseInt(v.promoMois, 10) || 0)), source: String(v.source || '').slice(0, 80) || null, verifieLe: v.verifieLe || null });
        afficher();
      }
      else if (f.dataset.f === 'effacer') {
        if (v.conf !== 'EFFACER') throw new Error('Tapez exactement EFFACER.');
        const r = await api.effacer('EFFACER', false); await recharger(); toast(r.lignes_effacees + ' éléments effacés.');
      }
    } catch (e) { toast(e.message || String(e), true); }
    finally { S.occupe = false; }
  });

  demarrer();
})();
