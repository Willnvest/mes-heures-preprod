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

  const S = { vue: 'chargement', onglet: 'argent', etat: null, d: null, chat: [], conv: D.creer(), journal: null, importe: null, importProgres: '', offres: [], ia: null, abo: null, iaEnCours: false, occupe: false, erreur: null, budgetDettes: '', vueGuideRetour: 'ferme' };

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
    if (S.vue === 'guide') { main.innerHTML = vueGuide(true); return; }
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
      + (S.onglet === 'argent' ? vueArgent(c) : S.onglet === 'coach' ? vueCoach(c) : S.onglet === 'guide' ? vueGuide(false) : vueEconomies(c));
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
  const OWNI = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/2wBDAQQEBAYFBgsGBgsYEA0QGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBj/wAARCAIAAgADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD4S3Y6UEknmgjmkr3ThFHTilyfSm9qUHmi4Cgmg5PNL370h60AIBmnUdBQPWkAucCjNJxS0xBzSde1LSd6AAgUUtBpgGMUUnPrS0CF3HFBJNJRQAUUUUAFFHelGMigBT0oApcUcUALikbJoJx1o3D3oAbzSqO9G4ZoyaAA5wR6UmSRS7h6UgGTQAlLk0HrxSUALzRznFGctS/x9aAG0uKO9FACdKKO1FAC9OaTrSjGeaOvSgBAKDR7UUALk4xSUUUAFFFFABk0u40lFAAeTSdaWigBpAo20vajrSGL+NHUY7UntRRcAzRjiik5oGB5HvSYwaWl9xSATkc8UtJweKXAoATFBpeKSncA70d+tHIGKM80wENJS/jijHNIAxxQODmlI7ijIpAL260e+abn8RS9BQAuKPajqKM46UCA0ZHQ0tJjmmAUUfjR3xQAo6UhFL3opgFFFFAgpe1JRQAUoFJTgaAF7dKQDnNOooATnPWjijPFJk596AFJFNzRiigA+nSjBpSGAyVIB9RU1vbPOG2AsQM7V649fpSbS1Y0myA8fWkrSj0x5/3cI3OCSzEkYAGTwR071LHoV80yLHatKSwXB+Xn/DvxmodWK3ZapSeyMnax5wacoJOAK6ceGmWLdvSWYthmwdq+wB6n6/hS2ujWl7fCGa7CDk4t14UepJ4Fc7xtNdTZYSb6HL7WHUAe5pCrA8jrXXtoln9oMVpBI7higkdhgc4ye2TVY+HJPMw0yyv1EaShgfxxUrH0+rKeCqdEcwcqcEUldBLos9vlriyNsuMh1fzF/EYP6VmyWTKCXVQT0KAlT7Hjit4YiMtjGVCUdyjQRT/LJbaAc+lDxyKfmRh7kVtdGVmMooopiCiil4PtQAlLj3pMetKBk80AJQc4zS4HWjGe1ACfWjmlwfSkoAKKMcc0UAJ2paKOO9ACGjtwaWk4zSY0HPSjvQOOtHvQMM0UUfjSAMDNHGaOc0nHSgBaKOvFJzmmAH15pCfSjHqaDQgD2pe3HBpPel75zSACTigL70uBSHpQAhGBS8YpeaT8KAF9+lFLjNFACUZ9qOaAaAAUvFA/SiqEFFFL2oEHvR34oFBzk0AJRRRQAoPHalGCaQDNHf0oAfnimmjkdqOelAATlaFHFKqFiFHetWy0+dzkW0ewdZJhwPz4/SonUUFdlwg5uyMxI/NOAyhuwJxn2q5baXeTXUUEdpKZGPPy8n6V0C3Og2lr5T2lvPcBgS4OwZHQ4A5x9KtTeK5ftRu1kYTMpUscHAxg8gZBPr+dcE8cn8KOyOEt8TMGLSrm0lE94ihy/MchGefUE+9b8urxw4tltLdA0IVmEYifjBVgV+90756kViXWt+YgCDcjnc0T9CemPr6Hr9axLu/cahiUHy85GOMcVxzqOrrJm6iqex0v/CRNbySPHgS7sEZ3A9ckccZBP4GopfFt+z7YnjXBC8j7o7D6dB+Fc1CxlvXbf05579cUkOSDeSHq3yjuxA4/DNZWRpzOx0M/iC7NuIVmYs42nPUknk/U5qpFqsv2llWUBM49ASOazEinmZyiksRkn0FbNrpq+SGEbMM+Wid2I+8T+tTsUrsbJfzvGsYlfpxk4AFWrW/ezi3tH5gPHmTDj/gK/wCOatQaelnbPdTqjEHAxyXY9FA7j8h9elZNzZ308rTSRSBjwkY/h+p7fQfpWdrm3Nym1F4tubRVMkscgPAjxjA9OKmj8R29w++ezg3HhgIQS3pnnisqz8K3s7YuriK24HXsPc/4mm3tjpNixjW/E7qeB/D9f85paIq8mbUsGnai4CeXaliD8rAL+OP5c1m3nhhxHu0+7jumA/eJHIAVPtnr+dY32qAEBLfc3ckYzT49VkV9vlTn2VMj+dbU69WHwv7zGdKlP4l9xBLatE3lzq4k98YH4iqzoV+nT6V2Fvq+mXcbLqNonzDlpgw/IjoabqPhu1uY/tej3kEsb8pFIwDf7u7OM/XFd9DMIt2nocdXASteGpx1FW7vT7mykMd3bywOOoccfnVUjHBzXpxkpK6PPlFxdmBFKv3qMjNL3qiQIoHBpaKADtTOCc04nikB55oACPQdKbT/AKUEfLxQAzFFLjFJQAUhFLR1pDQ3oTSijHvS45oC4YFGKKTmgEHfNJilopDDpRS0fhTEJjmmkelOJpOTTASgCjgUvGOpxUjFFJQP0pcUAHWiikORQAoozx3peozSAGgBRzRjmj2opk3DgUvGKT6U7rxQA3vzS9qOOgFLxgHNMBOOhpxGelIRnnOaUD3oAaAQelO2jOaWk70AGcUnB4pTxzSHkjtQAnVsCpURDyxwOn1+nrRBDLM37tCe27sK1I7KC3RZbuTEfQJHyzfjWFavGmrtm1KjKo9ET2dmWtvOFukMEfymeVvvE88KOTUl1d6fGu0JctgctIBgn1AJqheawZI/IgiCqowECk7R/jWM5Mj72Ylu55JrxalSVV3ex6kYxpKy1Zo3GrwgbfLLoRggNjP9Kz0uoopiYy21v4W7VEY8kne34qKj+zlgTtIJ9DSVkS7vUUysHKH9O1TEiaMeYecD5vpxVdoHaEH+JTgkelT2m0zbZOh4ND7oI9mOCNHIEU8OuM+/+cVrWOkS3FpuA+VGUnP93GM/mKda6XJJKxaNnhXhio5UdiP1rdN1b2WLXlVRXBLcbmwCh+lZuVzRQtuSLb2tqTYooYjEk74GC3XYPpViL7MflbKQRrt3KOXz1C/4ntz3Fcnb3dw7MZ5HiG8vK+OVAHb1PTiprO5k1C982WQW1qv+rQnJ2+/qfU8DNS9EXF8z0Om+0LdSpHpdvsjHyAAbwvqST1P+eamWyW3i3yMLq5Gf3Kgtt/3j6+w6VmNrthaH7DpBklkA2h1HOT/dHb68fjWsviH7LaR2/nedMPlEUXzY9sDgVN5W0VjS0L6u5njStcu2ZMw20cnJyg/A9OB+NVbnwusKl7iVD6MpDk+4BIrZkXUdUUv9shtx2SKIyOx+g4H4Vm3ugXrHzjNckn+J7YLn8yKObzGoeVznp9O2SHbdPIo/hAwR+H+FQ+WkTj551PuB/I1r/wBigy+XNeBHPGWCnB+gPFQXWjSQSMkd1C7D+GQEH8jxU+0V7XH7GVrpEUGpmDKrcdfUKP5VpWWt3CDy4hbzgjJTCr+fTmsJ9PJB8xBE3qucVG2lzD5tqOPVSc0NQl1BOceh2E8S6rEsReW1lByiSnKKO4DckD8xXO6rpVxYy7J4MLjKzRj5euCDjjOfSpLA3C/L9uG0fwTA/o3auhQwzWPk36CSJuPNSTDL/Q/1rehip0HZ6ozrYeFdXWjOFYFeDgj1oA44NbOr6FcacBcoUmtJDw6MDg+/oRWMQUcg19BRrRqx5os8OrSlSlyyQ6ikwSOtHbmtTIXvSbfWl70UAJ04/WkyfTmlOc0nbmgBDnoaSlwc0dzQAlHejtRQAUd6KTNIYtFGaD70xCd6O9LR3oGA60UGkPTmkAdRSH0o7ilA5pjEOMUmentS5IA4pOppALx3pe3FIM0tIA70deKQ8c0o60xB26Uo460d6KAF9jSUUoPFMQUE96O+KcBjIoATGRnNAHGaWjHFACZ545FOoHHFJnI9KAFpPrS0hoAMbsADNSxw+ZLtA3H0zj8KjUnGB34z6VsaXahJVmnwkWMsf4iOtZVqipxbZpSpupJRRZtNMjhtBeXsx2chY41J98Csy8u5L272wRhUT5cJ2A6DP+FXtT1G7v2IiLQ2wyu7O3I9B6fzrEub1YUEUQAX0J5NeDKcqr5pHscsaa5Yjp/ljBlHy9hnA/KqE00YPAYn0AwKjlnknbM0hOOnHIFMDxIQfKDn/bNNRMnITzRjhSD9acJ2JyWJPrmnowYZWDHtipvLjwGkgyvchsEflTugV+jH2sm6bp8zdM9D/wDXrYXRJZYzPAhOc4GOhqhaWtoXBjfg/wALEEe3oR9a6qzM9kkVyZmETqEcMeh6Lz3z/Me9ZN66GsVdaiaPfhrFkKlLmE7DjqR6H9MfQetUtXxqemm9VQHgCpJg8kZ4P06VdvJ7Q7pirxTN8rsp6f3W9x2rJswz3jJOMl8hueDnv71DdtTRK/usoyv50s5IZl+8VH4fzOKiBeRfKC7s+vAB9sVra7FHZX5s4wdyrh8eo4A/z61i+aRHhQQ5zznoOn50QlzK6JlHl0Z0VrDoml28YOLm4ZcyAH5QT/DgdT+lbEeuaPZ2I84QxAtuEEYy35D+ZzXAh3VMbtg78cmpY4LaZy8ud5985/ClKmpfEzSFZxVoJHe2XjO2eYxWlvJGr8l2iJZsfToKsvrFncoI/PW4kbIAGNw+pwcCvPpVltmVVt9yHpiM4P1HWtG01pYZ/KuXZQOAFjwP55Ap+yj0BVp395mpqtjOkZlPmMCcnYrDb9DiuYkeZG2xzyE+indj6jivSLDU7S6gAigmKjoSnDcemai1PRba4Vp5NMlHPMkMuSc9OMnFRdLdFuLlqmedpNc84lVh3XJBH4VJFe3ETfLK5H90mtC/0/TkO0ySIwOFMylCP+BdDWbLbFTuQrL/ALSvnP41Xusn34l6K/ik5kBRvXacfmK2LG4gtyLhZIwG+UkpvA/A5z+Ncwxl6qCxH3h/F/8AXq5bXqhlDxg9iw+Vv/r0lHsPn7nWbYfshhc/JIP3chHyn2z3Fcnf2iR3TRqojYfwg8V0Ng5yqR3vlLJ0WZMxn2IPQ+4/WpNV0d57TebbDc7WB6eqk9COlb4XE+xnZ7MjEYf21O63RxXKkqRgjsaBVmaEq4jkBDjgZ6g+hqt0FfRRldXPn5KzCjIpevFAGKoQmTjpQOlLSUAB6Uhxt5pQeMGjr24oAacjikpT1zSUABpAOOaU9aPrQMO+KKKKBB7UhOKXNHHegAzR0pMUCgYUlLgUfxUAg7UmOOaX6UD3pAIOBS/Sg/WjtQMO1KOlFFAgxSYPrS0vtQK4h+tKBzSUdqAHccUvem5NOGeuaYC0U0EZzS55xQAtFFFABRRUkMcssoWNCx/lSbsrglckt0LSiPgZPzHGce31roZbRxAEICoPvDOCT7/Tviqlha29uxnmk3+WNzEcKDjjB7n9Kh1G5NxA29zbW6jLDoT7e7GvExtb2k+SOx7GEpezhzy3Zl39y0shSEExp8oY9PwrLbapxn5j7ZNOlnadgkK7YxwBT/KSFB8wGRyx/lWGkdAu5akIjUjc4b6Z/nUsQhDZERP0OTURYZyq592p0YmnyFLY9h1p6sE0iyGYHBiUADncuK1LONb0Dy7aNpYwS6nJWVfTjkH2/KqVtYTMQispbP8AGwAH51t2aXNmQ5a3UdpB1B9Qc1lJdjaMn1Gx6VZuCbZWhlwG2B+D7c//AFqswXDRxSbVZo1+WWGTHIPXnp9Dmra6xF5TR3VtvUnKyh1Zk9drKcjPoQfqKbJHZyTLcRyFpD92UfKW9mHQnFS5W3KUL7FKZEE6ybS0JGDu649D61o2OnpJdFEKujDcATkEY7H86sQ6NcKC8FsQjdU27kY+ox0rtdI0C2j09ZpETzjwI5RgMcZ/z9RXLWrJI66GHk3seevo81/qdw8gJCMAuR1JbaD7gYP1NZV/p0drdPEkTSybiAoHyj6+te52ngif7It7HayNJuKmPyyAyjn5jkY/nWddeAi0k7CKX5xkhSBgjI27u4+lc8cbBPc6ZZfNrY8FuEk80tJ5YY84Y800FlGTCoz3IGK77WfBrxwho48SHAIweD3yT9DXF3dve2nmRKdyj+Bv5jNehTrRqLQ86rQlSfvIs2t9KsewqDGRtLKxyB/SpBp0RKickxOMq6np9DWRDctFcDfECezpwa6nTpIprUqhwrAkqy8ZHXj9fxNE04O6HC1RWZSiguLOYItys0fQPtzn6gg4P0/Wtyyg1idG+zWdjeIFydp8uQAd8oQ344IrPe0dwXQKQeHAbB9Qfr796vafH5qmMu8N1ENyELkN+B6//rp899Rezs7GXqNz+8k+129zbt/eb5x+fcVinyg+FEeTzuXgGuuv1afi9dI2YZDcgE98E9Poa5HUdPltm3iIRg8/Kfl+vp+VVZMzu4h5ksLhZI2x1GeQRViK7tZH/fID6/NjP9KoQ3csUQEjkxZwQwztPr/9erTxROflRMN0kXkVLVnqaKXMvdNq1tY3jD6dIUZv+WZchW9ivIP4ZrVtdYktiLW7iCqOBKOcHuCeh/nXFRzz2cm2NxH/ABDJIB/pXRabrkE4EOqoyqRt85AG/rzRKnda6hCrZ6aDNeszFcrOAGt5OFl/un0Pt6VhzJsnYfjXbxQW7IbbzYbq0kGNwJBT6jqB/I1ymoWRtLs27nIXIV/7w9D7jivUy/E3Xs5bo4Mdh0n7SOzM7vS0053YNKOnNeseWLRRSHPagAx260dsCgCloAaenTmm96ec9aTqeRQA08mjvS9qSgA70UUUAFFFGKAAnFIetLRQMSlAyaKO9Ag6YpO1KRSduaBiDrSg5JFJjmlA5pDFGaO2KKO+KBBRRRTEFFLn2pKAFA5p3H500ZozQAp4xSUHJGaSgB/XmlpgNL+lADwMsBjOe1XLbzHbyYASx6kfl/j+FUwdoJ79BWzpq7F80BlVf4R3J4H1JrlxVT2cGzow1P2k0i2qJDAGnkUQQ/MQerv/APWrmNQuZtQuizYWJMhVHQf/AF/WtPV7g7haxMN+MsxP3earzwRafaIJQWk252sMfia8ON/ie7PXqWb5VsjNCiGISMOW+4D39/pUG9p5STyBySKLhpJJcMSzt1/wrQtbRIrQzSYI6hc/e/8ArVTfKrvcxSc3yx2IYbNnTzphtTrjpmr0QAjByqxjg+/timQrJqFyqMxCg844xUzOpdooGVUiHyk9APb3qLtvU1SUVoXm1kQ2sdtbskcgGPKhVY8fVsEk+vSo7aS+vJeRNKrHA2SEk/Q8Vc0Pw/NfyBxGShOM9z/U16r4c8Iw2vlkwgv3H+elcGKx1OgrLc9LB5dVxLTlojitN8JX90ysbecIRwGbOPwrtdM8BQLJHGwzIDn6f59q9M0zQ0AQ+WEH+yMZ+ua6S00uKHhNqyEYPrivna+cVJaI+qw2RU47nCab4S0+KREgikDE/fWHZ9eo+b8vxrsbHw5p0MRdYJo2CjMkjEHH+7XS2mkxRszmMOzDBY9cela9vaYQIpAHbArzamNnPqepTwFOn0OcttKuZgRHM8MTcsSRn/63AqObwvCyYPzuBgNyT9eefyrsFshjIHNSpYkpjYPXNZe2n3N3RproeQav4ZhcGOe0Riqbd20YPPBHPWvJ/EfgJ/PbbblTj5UwcsPWvq640RHGTECQSeTWHrvhxJ9P2iMsQPunj8jXZh8fUps4MTl9Ksj4U1nw/NYXbRPlR33DKn/CqmnXU2nynMcjQtxlTkAjv7etfRPjTwQRaSziF2K9d4zXiGt6JJaOHjjYjr8px+NfU4THRrRtI+PxuWyw8uaJo2ZR1ScBXhddh9vT8v5EelW7qzm+xCa3VlljGQQcbD7Hup/wrO8LCKeObS5HXEg/dHkEMATjB/H9K6WynDaVLBOD5sB2Me4H+Hb24rob5Xoc8Vzx1KMV2uqaA0k0G5422S4QEI3Y49DWK2lpOjmxuEdOjwv8uD7eh+tdHp+22vZl2hbeddk8R6A9ifUHOD9Qe1cn4iin0PXfOTeLeb7rE5x7E9+o+lbRd3ZHPPS0mc/qGnvZ3HyQjBzxyM+oI/pUFvcmE8Z2HJXvg+mP8+tbdxefaLYtjzkP03Kff+hrCkiVJSHJ2SdGHQ/4GtE+ZWkYOPI7xNu3NndjZNGBJjO0jAPuKe2iyxwGW2dZwP8AlmeG/D/P4ViRsYGEM5JjzlXz0rdstTubWVEdTcwdiPvAf1qEnDY1vGove0I5NQ+yQpJGHjmiO11fqM/0/T2q5fSxanpYulIRgoJDc57H8qmvI7e6kSe3iikY8FypBUnsRnFZ6jyvNiaPyWRSeAdpB4961pv95GS3M5/BKL1RjyAlucbsZyP4qZuqxKB5zYLNs6k9+KrDBOK+kg7o8GSH0UdKKokTnFLSdRQKADg0dulLSd+tADTijtTiOab060AJRTm603tQAUmeaWkNAxc80UUEj0oEFJ3paTvQNC0nelpO1ABRSd+9LzigAHWl70lLQDCjvRRQIKKKKAF/nQOtBOaBnjmgAPtRgmlIGaXAzQA0AZ5pxz+tFJ95gKAJ7aPzZgCcAcnjOfpWzJPFaxrGrAmPIA9Wx1P51j20mG44yw/Ic/zxV23gkuGaRpGiLnJPfHoPrXl4++l9jvwWl0tyGyi2yG+nXzHL4RT3b/63f3+lZt5O1zfuQ/mkHO7sT6/QVp37qVSG3DKNuxBnkDv+fc1lsFRSeiAcAD7x9f8ACvOW9ztlorIfZ2nmyZLfL1eQ8YHfH8vxqzfEtKIoQAqgDA7f54qeKMQ23lHkpzIR3b+7+Z/SpbOzIzPP1PKj+X+P4ispS967NoQtGy6kkcKWGkqVKGSUiMHrjPJOPUDJ+uPSk0qx+03IwAy5yT6mmXknnXMNoOihmOO7Hgfhwa7Dw1py7AqnHIGRzWGIq+yh5nThaCrVFpojs/CelKkUZA247+teoaXYLtBCn8q5jw/aBEVVx2PTrXoGmxIEXcAPrXxmLquUm2ff4GioRSRftYNmCRk9a17OJCod8ZqCCNdoK8jPWtGCEldycYrzZM9VLQuW6ZjA4yKuxJk4AH5VWgQh+QefStO3jULzkk9sURM56FhYAI89cdOKnijJ5KnHbFTQLuQKcAYyTVyOFBLu2DgHBrojG5xzqWKclszABUC+pzVeXTlZGG3qO+K3413qNqA+ueKdJArRhSgJ6njNbey0MfbannGt+HYrm3kVVHK45GR9K+e/HfguSwaaaS3xA3IZeiH/AAr63vrZQN2TkjpXnvi7RlvtPkikX5WBGDTpVnQlcdSlHERsz4mutOvNE1CO8tnyVIcHtx/+v9K17a6g/ts3GzFvcplx/ssuD+X9K6zxFoLwS3ECplVJO0jkfSuAnMlrCkTqcxEhcjBKnnH8/wAq+qw2IVWNmfIYvCuhK62LtwJrFWMjCcRtsf0Yev0KnNJq1vHqXhtkYh2izJGxOSyHjn3HQ/WqZvy90FY5R1XOeh4/+sfzpdMuHgmMAfmNjGhY5+UjjP6/98123drnBZJ26HExtJYzkL80THHP8jVpvJ+8qh4n58tux9KXUIhaX8ttg7ByFPPynp+XT8Kjt2DI8bE4HI9fcGt5a6nJHR2EliWOFmjUvCT9w8gex7j2P/6qmtgssSi3diRxsfkj29GH05pkpmtJwVPmIRk47j1/xFTR28FwwnglZCOpQ8j3+lLm01K5buyNKGdbRhlWG5cgsNykex6j9a3Yvs17p7WslmnmOhMcsbFhKcdiO/fBxXPRvfRAee/2yLOQ4UFv/r/Tg1r6fbSXB8zTrfJDAsIXZCD6lTQ9dUxxunZo5a6gktrto5Gyy8ggYyMVSGd1drr3h68kt1u1tVV1GJgHG7oTkc/NwD9MVxhG18ZB9xX0GErKrC63PDxNF0p2ewueM0UUnPrXUc4Z9jS4pB16mloAKMUUUAIeooOMYo7imse1ACZzRRRQAUUDmigAo70UUAFIPWloGc0DCjPNJnigdeaAsBFL2pM8mloAKKKKBBRRRQAUd6KKADtS4Jo70o+9x0oAUHjmk/iperUduaAEA4+tOXhgcDikH1oJwaALECriRzjaBjHr2z+Ga0fNCw+SFxxuaRuPqfy4+lVdOh8+55OI0XMhPQL1/HJwMVPLEZgFIxEx+Yk8so7fj3+teRj5dD0sFHqUcNLHJcHI3/Kmey/4n+QqKFRNqkanHlo2456cc4/TNPvroJKQgBA4AHH+elT6LbtPc4C7mYbBn1P3j/OuB6Js60uaVjQFuTpsTkYMjFzn3PH9fyp52LKkSybwFyCBjBxz+ROPwq7qZSK3jWPBAQt+GMD8+KyElAaZyfuAID/OuWD5tTtqR5LRRJaW63GoF9mAEGPyH/169B8PQFBGemQK5HR7YyTAY4KoMnt8or0bRrYLGpIycV5uPq3dj2Mso2SZ3GiH5VBUg+tdvp4VsMexrhtLyjJg9MDBrttLY7Rz2zmvl6+59hh9jp7aMEL1x/KtWEYKknIx+dZNo+4AfnWxb8uA3T27VxM629CzEmGyuSD69q1YI+M8+/HQ1Tt+H7AHuavxHLYUYGc4q4ownItxZTIU9B3q7EdxA+UnvVSIAjAC8np0zViNdrjaeep//VXTBnJMvw7EcjnrVl5VReAuB9BiqI3fd4PcECnocZVgOO/HFbqWhzOJUvCHZsr8vXjmuX1WHzQw7ckV0t0TzjC9+KwrsZBHbFclZ3O2grHinjbQQtwbqFMEdT6g1494m0iIQGSNNpxtKkdD2I/z3r6e8QacLyxlTbnjjivFdf0Vnjls5Bz29fY/hxXZgcS42OfH4ZTTPBrmN0jKg7dvKn/PvVJLiYXYZThtvA+nI/XI/Guk1e0aPfK69PmbjoQcN+HT865q7yknmgkEDIHbFfW4erzxPisVRcJEmv27XVtBqUDfMBzjrjqP/ZqxEnDcj5JRjPHX/PpW5E7XGlyQLjI+ePuPXH8/zrBkhDO38Mi/kfau2k7qzPPrRs7rqacLJNBtlGNvG5eqHtikmsJrdvtEHHGWHRW9wegrOt7p4pgsq54wVPcVuW15GFa3lBaJxmNzzj2YdiPUVMrwfkVG1Ra7lSK/lhkBjnSIt95XB/pmur0HWkjC+TGHkHPJOwH6f41z9xo8EyefudCf4l+4frUmnafMLoBjJkcBYyHU/TPNFoSV0F6kHZnotj5mp7WuL5Et3yJtijcxZcAZ6AfrgV5NdwqkuVTYey5yCOxB716lY2qWWjyJIrvPMhLORxCh4JAzyxHA/wDrc+X6g5aVAgIjUHAzkg55rvyu6nLscmZWcI9ynnml+lJncfSjHPtXuHjC0UlLQAnfijqaDk9KQZxQAo9KCM0UtADSvNJjn0p1B9KAG9utHancHrSUAJSUd6KACgfeoo75oAKKQHPtS0AJilFFFAwwc0UZ5oxQIKKXtg0Z9O9ACfSnduKQjApQRigBPxpy/SkAzml7YoAQD5s5p3FGKKAEx+VLHG0jgJjr1PQUVasVU3kKsm5N+SOze1TJ2VxxV3Y0oIwlgYo0KiQrgnhpAf4vYHnHtSXrrZWCJ1fG9mB7npW7Y+TLJcXkYSRpBkjGfLA4246g4Awe3Irj9ake5uAqgIjEjIOceuT3P/1q8Ku3Kdj2KVowuZTMZnX1c5PsK63RIxDYPIuQzkqD6KOP1JFc/YQeZeLIFHlr93PfArqbRlgsYkAO1Yw7E9Sclia5MRLSyOnCwvLmZX1CQNcSqTkBlj/I8/yNZcUnmeaoP3pMfhU13Jut9xOM5Y/U1Bpqb5snpnNYpWgdLfNUO50G2JcMFHAABrvtNgwUA9hXLeHrc4U7T6fpXc2Nu+5cDv3FfPYqd2z6jB07JG9p0ADjqeeRXY6au1MEGsDSrVmGCOT0rrLG1YYG0Z6814taV2fQUVZGraoQQNp2jmtqBW27Qp5GetUraFlAOMjtWtBGTgleDXJa7OhuyJ4QxAHHXkHrWjGMxZHOOeRn9arwQbZiGwc88nHNXogFXB4Bx0FaxRzTdyWJBt5bnPUiraKwHI68YHNV1ADLuycHjFXITjGRxnp3FbQOeZNEmOowMDGKcVLYUMwHYdKljIwA3NWBbqynIbHUkk10KFzmc7GNMjFTgdP9rNY13AVJA6niutksWEZ24wfQVmXVpgn5QSffpWFWizopVkjjLmBmZkI7YOe9eU+OLF7W8WdYsDuwr227tyM5GevK9q5TxJosWq6XJEyfMo445rnp3py1OuTVSNj5W8RW8I1V3kwIHYiQHsrjn8ic/wDAa8/urEtbvFIMSWzmJyOxB/r/AFr1jxpprW0rpOhIjBDHHJUcg/lmvPrlRb6ukjkNBeQhWPUMynr+Iwa+owdR8t0fLY+mm7M5a1Y2t35YxwcYz1HaqWo27i6eWDscMvqO1bGsWBtr4yqrDaec9x2Iqjf7/KWeLBZRyP7w/wA5r2qU7tSXU+er0+VOL6GNIcqdy89celTWreankLKQ3VSTjB+v6flTnxIh3nlDzx2/Cmi1kK+ZbAyH1UZH+NdlrrU8+7T0NKz1Ge2IjeU8dm4I/KttNVjeNJPNVHGQTGGOfTAP+P5VzEclxHOTIpznPt+IxXR2lrbMq3cMLvMq7mMhwqf7vqe2D+tZumk72No1ZPS50UdwbfR5BLG7TMNypPlOoPOcenOPpXn92ubnayeWuNq+wHSu9vILa7szCVuY5UX967tkh24Ge/8AhXF31jcWVyyzYKnI+U5Bx39jXdl0kpNdTlx8W1F9DMAxxS0MPmNIOO3Ne0eSOwMZpCKO1FABRRRQAHPaiiigBD9aXtimsecUvUUAGcCkOMUE46Uh+lACUtA5oIxQAlBopM8UDClo60UAA9KKO9FAgp233ptOBxQAFfShfpSn2paAEOO9JjnNKTTefrQA4dOKXNFFAB2ooooAKlhkKTBtqk+4qKlU4YGk1ca0ZZhvZllLK7rkYG08j8auzwSnw+ZMk722szINzHHO3vWdaxb7pewU5J/lXUWBheAvL92Bcwoxzl+59/8A61efjUlHQ7MJdvUx4bXyYpAFI6RRqevqxP4Y/OrjyotjKxxlkfn0HQY/DH51BczMJlRSQmCuD1Zief5foKp3U5IihAADIx9yCSAP/HRXhzXM7ntU5KGhXu5DxjkdKv6XCRJgjlQM596qRxA6vbxkZXzRkf8AAv8A61bumQl9ZdAM7pFX8AKiq7RsaUVedz0jw7aE2kfHOK73TLX5QWGTxjNcIus2GhQIlzOPMxkRrycVatviOlvmT7IfLB4diQB+lfPVMPUqaxR9TSxNKlZSZ7Fp1uqAAgV0doFV1JHy14nafF3TopA00LMv+x8348V1GmfF7w9cgARzgjghuCPfmuCpl9Za8p6FLMqD05j2OBAB8uMH17VfiUq2ccGuA03x3o9xKiG4CE4wM8kdj711VrrtndxK0M6vzg/NXDOjKG6O6NaM/hZ0MbDYDnt3q0GTywQ34/5+tYUd6ASQDV+K6GdpPB/KoTCUTRLBlyp6CnrKFOc55qnv+UDd164rM1XWU06BneTDFSevoK0izJxOsh1CJcBm5BwM8Vej1e32hWZFxngnivn7XPiRcQ3Yt7VgksknlqzchVySzfkBXl+s+NNev5ppG1C4jikPG1ju2jgAHoPXp/SvRoUZyPOxFSnE+vNR8f8AhTTJvs91q9uH6YVtxH5VyOr/ABc8NW8oWKYzDswGBn8eR+VfI66heTSh4LaSVlOFDhnLt/eJ6tzXXeHvCXi3Wist7bxxQk5/0jCfkME4/Ku+WHpRV6kjghWqSdqcbnqmofGK1aeSKLy0LE4LHIPp93OPx/OjT/itoF3J9k1Yizdj/rWPy59/Qe9Gh/C+xhQSzzojEH5bdSg/MksfrkU3UfhdZyIy2d7JbqSSQVDg/UYrhqLCvRHoU/rK1OU+J2lxywpq+nSRy27D/WRkMv1zXz5qcDNaXdgiBZbYi+tl9U5DqPp6e1e8aj4H8U+H9NuItNdbixbJlt3GEceoA+79RXi2rSCDVI7iWCSGWCQxSxnqAw/UZwfxNdeBXLpF3Rx49uXxKxJFYw614djnTDSeUSp9x2/Ff5VxktuYnkhIbYQcAjkeortPBc4s9WutHYZ8uTzYVPVlz0Hvg4pvjzSI7DUFubdQIJvmRgOhPP6130qvs6vs+j2PNrUva0fadVozzJ4lMuBhZVxwejD1FLFF5c5Me6PGDk5xUt9CsaLI44UlTgZwP/rf0FZiSXKynIaQDow6j3r3YPmVz5qouWVmdDb3ARi0ksLsBghMZ/nW/pGoWRv0whD5HCAkL9fU1xq3d4qiRkXB4LsMMPbitbTNVjVfLaB/Zmz1+hNTIuDuzvbaAW9tdajKsVvbSNkpG27zpc8HnkgZGSfcYrhtfDnUGllRkMwDMh4PTO4ivQtCSe/0syuLdLdAQScqcY55PI/CuF8Qwp/atw43oEkGC5Bwp9CPvD3/AArTBS/e6hjEvYqxzbHJ59KMcU6TBkJHQnIptfRI8ETtRS4pB70DDvR0oooFcT6Gg8igCloGIelITjFOPSmkZNACZJoPbNAHXmg0AKOmaRu1FJQAUEdsYoooASloAooAKcBzyKbS9MEUABoozznFJ3zQA4DjNOHSmdu1OBoAMCjjFLRQAhOKXtR3o70AFFFFABSqu5wM4pKcGCAHuf5UmCLcW0REKyqSPl3HGfcnsa62yskTS43kEaxxJumY9ieQB+H865fTIt92sjKHSPHynv6f59q6288weHvPlYbi+AnAC55/HJGT+FePmM2koo9bL4KTcmcrPIsuoyXJJWND5aAnkknJPuc1nrL9ovI5WwAkeWHpycfzq3dGNNsQPK/MeehP9e9U7eIuhjwQsjA59vT8AP1rz7aHXfUu2Iz4itQ/RULN/wB8k/zIrVt7trJ/tEa77p+Y168kZJ/UVnWKvL4hfyxyIsDHHJIAH5113h3QvtfiKW8uBmKJcInqBmuetKMVeR10ISlK0e4uk+FNd124F1OGTcc73PJ/Cutk+FuprAGi1FXPXnOK6CwvVhYKq4I7eldPaXqlAJJAF9zg14dfHVE/dPpMPltJx9/Vnklx4C1DTmEyBSR/cbGD+WKoSadq1uQTAVZTnOOB+X9K9zL6QwJnubdBgnLMBwME/wAwaz7qz8LzyNEurWnmDjAlXGfzqI5lUe6KnlNNfCzyaG/vYlKS+ZuxwMn8x6V2/h3xXdWjiIs4ZwCG9xjt/nrU194X2ES20qSrjgg5zWQEl0+cCWLHOM4p1K0aqtYVLDyou9z3bRtbN5aQyuwLMuSM+1dVZ3O9hnPA9M14r4b1xBsjDZwK9T0W+NwisMen1rwq0HGR9BSnzROrJyoYfXrwa4/xpbyzWUghyW2np145ruLeAyQjKAe1YmuRBUYuOmcZ6CoUnBpg1zXR4re6FLd3UlzKCoflTn7oI5H86qDwtakqDmQqMAdhXZahh5iQAqdRWHqGuWmkW+5iXkbhEXlmPpXdGtUlojklh6UdZFzSvD0cZQCJIwAANo5rs9M03YVIYsB718/at4+v7eZnu9TFimDtjhxnI5wXPqM9BVW1+Mvh+zjuFe/1aaVygjl+0yjaOQTgEZxxj3P1rZYCvU1SuYPMcPS0bsfU+biCM+XLlc9MDj8RUZ1Pghy3TseK+bV+MXhmS5VdK1/XLTC7IxcSmRS3qQ4Ix0HUdSeg56q0+Jl7a28L3LW+r2ZAzc2gKyKOm5kPVSc8g84OBWFbL61PdHRQzHD1dEz2OW9imXy5EBU+ozXjfxP8JWBcahbQqhb5ZNi8HPfFdzZ6vaatp4vbCeO4hYAq0bZFR6zZSaroU0TJuYrxxz9awo1HSkmbYilGpGx8u3Kz6Nr9tqAiGIHCSAnhl6Hn8Rz7g13Xiiyg1XwcLqGX7RHs3I/dR1Gffsfx9KtanoMN5YXcUy4aMYfIyAORu/DPPsT6Cub8K3E9ml54f1NXikt2dQHGRIh4YfUHBH4+pr3VU9olOO8fyPnnS9k3CXwy/M85aIT2kqE4YAkY7Ec5/SufdJBKUCMATzsx/n8K6vUIWsdSk28NG5/EZx/n8Ky9T03zHWeBcBxk7Rnn/P8AnivoKM0vRnzGIp82vVGVHFdRMZE3P67VH6+lbNpLcDYJ4go6jJwT9MVZ0nw5qVyqSR5RdwTLHBYnsO9dTpXhWQ6lb2oYiaWQIQAASfcjp9KxxGMhT3Z1YPLalX4UVLe+BCK8og5+UROrMcjtuAx0rJ1e4F0jAqFI6B+rrnuayppGsvFt/Z/LhbiRCHXgEMeevStS4n8+zeCZSJFQNH7Z9K7cL/EUjgxP8OUWc86qCwGcdVz29qiqaZWT5XGHBwahr6OOx4DVmHOaOtFFUSL2pDSnNJQAUUUUDEPTrQeBmjNGOOaAG0Hpk048CkOTQAhwDxmkpSO9JQAUUUUAGaWkooAKUE44pKKAFoxg80lOGRQAo6UopM0ZFAC0gNB6UgGV7UAOopPzpaACik+lLQIQ5xTijPKEQZbO0D1NNJFWLfIu0l4wOTmpk7FJXOh0m0QN5LjKJksw/iIA6n0/z1qTU70um4KPk+6M8A1MNtn4fgZVQTzAu4zuIXPU57nGB9KzZWTaIz8zcFiBkrxXhTvVm2e1G1KnbuVBppm09rp5FG4lfm6k+v8AhSwwsWeRgNiIQuPyJ/nWhA3naU0TN+6WYE5/3fT0JxTWs57awcyAmQglx/dGf8Sf0rhqScZOLO2nTUoxlHqWvB1obnXriU4zGg2/7xPH5cn8K7sINOvxEvAKDJHvz/Wue+F9t9r1S/JI2KyZJ9CGyfy3V0l8N93NI7BRuOOK4MVLWx6WCjpzIdc6lBY273Ez7VHv+n1rlNS8b3nz+fcm2hPKwrwzfVu34dDWb4nu7+TMcIEqA5GDj8+1UfCGgyX/AIhjl1GJpAPm2nnH0HelSwtNR55l1sbVcvZ0kTnxvfafcQ3SaUhRwQrXSl2lHIJ5z2Yj8sdK77wf468Z+JzK2lfD+LXIrGHzLiNIVYsCoRSePmORnaOTg9hUfxH8MWEFrp2spA81qIfsrtHx5DlsqzDsDyM+uK4LR11fSvE0kmg63dWy3K+S6WUzJ5y/3CqnJGe3rW7jhvtLocinjH8Eup6lpGueFfEk4h8M302g6q8m1bObJhbCgYZTwCTkkrjGauT6jM0z6Xrln9kvE7E5V/RlPcH1rb+GXw40SX4Y69e+NHjsL6/ugbCOYFbmIRrjzQvVcsT16gVzl7cSabeR6J4jmj1ayUqsV/Aj+bb56ZyPmA7+hH5+bXpU7+6/8z2cLVqyj76t8tGJYTNZamoD/ITmvdvA9ylxbpzk+/SvCLzTprW5jUsHBBIYdx2NevfC+RmjVWfpivHx0U4qSPZwMmpOLPoHT4VbTi5THyjI9K43xLGZA6IpHPNd1pbqmhspxkr1zXK6miSXLY6cjPSuGtHSNjpoN80rnkGvxXVuzFUYpjKkDtivHvEF5fJqGyJPtF5KPLihHVQT1J7dq+pdUtEm8NuE8sMkbYd1ztPv7dK8auvDkelwNKbuyWeQkzT2qlpXDY4Z3J4zzwODXoYSpFO7McRTlUTUTyTxx8MLnTvAdrrd9dSXF3Jdqt1KPuRIQcAD0zjJrjvC+rax4F8V/bNL0rSLwSW7QsupWwnUBhgsAf4sdCK+iLi8vLjSZ9Kl3X9lMhiMNyFcP7ZA4GK560+HGgLcQhNGnmLfN5UmoNsQdMdj/wDWr3KeZcqsj5yrkrk25anA/DrwHD40+I9+2o2sLWf2KW6vcIIo4CxGzAHC89B6CszWvBmr+HvErReEr64mtS/CljtP09u2a+mtD8Gada2jWsC2WlwTMzywWjEs7DGxiOjcdj7+tdDF4V0ayjIWKNAcZd/Xvisa2a8q7mtHJk32/Cx5B8PNO8UQObq/0yezlfh0twgib1LbieTxyAK9v0uwZ7AeYkKHGSNxkP8ALAq7plrFCimEfIOPu4xWnIn7vBOBnBAr5vEVvaycrWPp8PR9nFRvc8U8YaLNpes/b7ZMqwO5D0YdxXB+I/DUN5o6a7pW4NEoWaNTh0P8J/p6HgV9CeJNOivrB0ZQTjcD6V5lZ6dEZ7mzkIU7WQOBkFT/AAsO49vyxXThK7iubqjHF4VTXK+p83XzveSI7ECdMocjG72NTaXN9k1CNZI1MbcfOMj/AD3rU8ZWUll46uoZETLsCCBw/A6+pOM+ufeqCKvkEQzNHxnBPT6H/J6+9fVKpzwXmfF+x5KjXZnuXhHwnZXOmpdX9xCgUfuzCQEXPX5RnDcjlietLp3h+3tPGcN26hLe3Ely5JyMLk5z+XX1rB+HV9G8cUWCzHiWLOR1wa6v4papD4Q+EniW8hI827VdLtCDg5l+Zzj2QH9K+arQqVK3sr6t2PsMPOnQw7rdErnyVfXI1HxBe6nECBNcSTbB23MSP51tTXUi2cBV2RyuwHoQOvX2NZujoWYlySmec9SKnvXIwrcspJOOhJ//AFCvvsLSvNW2R+Z4ipaEm92VrhjLEk2fm+63v6H+n4VWHT3p+7MTgn/OaYM7a96OiseM9dRe1FFJkdKoQtFHSigAopM4oB9aAA+tIckU6mk/SgAJ+Wk7UZpPrQAvWgY70lKBxQAMAKSjvRQAUUUUAFFFFACjGadkY602lHIoAM0bhijbzRjBoAB0pQMUtFABRRRQAlHvilooAKltcNexIxwpYZPt3qKprb5ZvM64HT1zUz2Y47o2tSuQsrIuSu7AAP8ACOB/SqqyLLE+S2/O4luTn6VWvZN99LNkYZ2wD29vamWi5nyCMk4x19/6VxRpqMLs651HKdkbmmbGkNu+AkieUCezZznj3qvfP+8aDcxCkqfapIWVTvRiWHQ46e/8qSwtJL2/kcozooJfHv3rwcTbnc2e9hruCpo7f4PLtutfDAfu7dHIHvlf64/GuoSB2d1ORuP4VzfwkUQ+NNStCcC400lweAWWQNx7c13ckKR3OGHzZJJFeVjHd3Pay+Pu2ZzNxoUUkpZ4mYHIJxTo9Htd6+cvlhQoGBjAx2967W0soryPDR788YbipZvBt4wV7OdIh/cJZ6854uy5Wz1FgLvmSMC1guB+6g1hjDt2+XKBIDx0O7PGeK6PQNGNqwnVLZG35LR2iRDbj1AHrn8BS2/hbxFHIFEsYA77cVvWfhi/Zgb27kdfROM1zzxV9Ezrp4VLVo3LLWmtrZLaKQTODkmNRz9TjkU3UEa7tpJLm1gKYyWeMAjjrxWjp2hw2ygkH5Tn5uc1HrsiR220f6sDhDWDrdzo9j2R5JqVqQFZlGV3cDjaM8Cuz+Gr/vXRTgjpXM6oQzuB06Zrd8BSiLUkU5UFu3U0615UhYeCjVPoXSZZTpmCScDn0ArOuwpnPfaeTVvSJytrsLDaEwv+NV5QHkcDHX864Z2cUdkI2lK5FHDvRlG0ZBwa5fXvANje7pVt9hPXyzgj8q6u3Jgmwc4yetayFWhJLKT15FXRmZVYOLujwa4+HmoxTE2N6RH7pn+WKltPC3iqGZUjngmx0JBz+te0SxQrlx8pI/GqroAASQrsAa2lVQoqTOKsdC8SeWPtd68R7qluG/UkV0FjowgkVrie6kkI4Lxpj+ta6xu7DktnkYPHSrtvblEMjAtk9c4/pWXxMqzS1M9rYxj5mZx15A5/KqNw8kc/l7F8oqSX3cg+mP61tXrKCAg2nB5I6elY0oIDDHI7npWNRWeh1UY3V2ZF0pHOcqa4LWLQ2OtmaLpLz9TXodwP3Q+UHNcX4rG1IWjHzK/8PpW2H3sRirKNzwLxxZx6h8RoIHQtbu4R9pwenXP+elP/AOEQt7bS5heMgXdhJuhRh/Cc+vUf/XAPTf2GNZ8XXTlwnksWjkz/ABLg/h1/Stjw1DH40Go2V3CiWRJVsLlm7B/zH6V7U8X7OKj0S1PnKWCVWUpvdt2PLPCl6/hbx9ZS3krpaSSY+0IcoQeAxHccYIz24wQK6z45aiviK00rS4Z0Atnkv544yGyzgKh/75UnOO/TmovEfhgaTbXPhd1juo2RpYrr/niw53jH05H0PUHPnlpqFxqCPdXlwzXiBYJGPO5ANin8PlrroKNWoq63RxYpyo0pYd7P8PL8jl5MQblt2Ajj5bjqT06/zqlcP5ybuMjrjv2rR1lBBceZCco+CR/nt1FZKEeeq5+Un+dfcYWmlBSR8FiZtzcWMOMAAUg4oBzS13HGJmjAJ5FLRQAUUUUAIQDSHHpTqTHGKAAHIpCDnilozQAyinkZFNxigAoPQc0A+lBxigAzz607AJptKT0IoAbS0lFABRS44pKAF5Jp3AFNHSlX3oAUc0uOaAMUUAFFFFABRRS9utAhKKKKADGeKkQ4DCo6XPPFDGSuRLI4UZydwHvVvT7Z5LqFQNoVS7Z9/wD61VYQWdSpAKnknsOua6K1SNA0gGN68Z6hev8An8K4MXU9nCx2YWnzzTYy5KRRFANowOn6Cp/DrRf8JTBG+QkgK7AevH645rKluWmuXcHhBnLf3qjsr57PVUv0AzAwKZ7kdq8mlhnWhJvqj1p4pUakLdGjt/C8zaX8WNPimJQSzPASehV1Kj9cGvVNRSRblclQ2eccVxN/a29x4ej1y2UMyxRXFk+OVUtnn3BXbXfzBLuyF6hGHYOOexGa+dqy5lZrVaH1tCCjNtbPUtaOzBsnoT0rvdMKt6DI71wWn53IFwT6dK7LT3ZVUYAHcV4mIjqfUYRJo6uCJWRi+CT/AHepq5HaLwduB6Cqdo5ZAMDA6k9q24iEgDYBPUGuKx1SiijOqJHt5znO0VyevgtE3PAFdhejKHYSfTB7Z5rifEtytpbTPLnI6E0RT5jKaSizz+9KxN8/rW54Phf7asignPtXF3F5Le6jEoBCyNx9K9R8KWnkxIRweDnOK7665admcGE9+rfsepaKz/ZvnYcdjxUrt+9LZAwetQabDI42op2kdhmpZbd493XjqK82UXZHoO3M9S5GYZ9quyq2OCauR2wQk+YpHUc1zAlcDjd3/OqUuo31iTNud4h98f3acJpatGc6MnomddJGvm5Y7u3NMWIyncASoPA96wYPEEVyAN43Ec1r2t/AECknI7dK2UoyJ9nKKNa3t1L7WJ5AKg9v881faACEDjI64HFULW8iAK8DuoJIxU0t7gHDAjqAeK6YuKRyTjNyMrUUKj0PWsa4PIDMffBrUuZxLIeckisi4YYxk4zXFUabPUoxajqZt3KVGByM5wK5DXx5zCNeoBOa6LU3kjt/9H2BtwGGPAGeentWHdoJUfv8p/OtaCszkxk9LHB6bavHbSpKxL3e5+Dj+I5yfccV2+m6fYaTbR3GjRvFG0QWbIxlehP4ZB/Crmk6BBJp4vTGGZHCJ3wB/wDXJ/Kr2iRi4sbozH5YpXgII+6w7GprVHKbZjRioQSOE+Jz6X4T+GN5eyCNr68X7NDvGSzNwcewGW/CvluJjb3TqzEhhtYZ+8pFem/G3xE2teOYtFgctY6ZH5PByPOPLn3wNq/ga8vdW3IpwccZ/CvrstwjpYXme71/yPjc2xvtsXyLaOn+Y/VYNsj28jAkgTRue4YfMD+P9K5so0bZbt0PrXVag3m6RDIyr5sSmPOc8dcEfUda5d3O7g5UgHBr63L5uVM+Rx8FGoRjjpRRx2o716JwCH60vbrR9aKADtRSZ5xS0AFFFFABSAD0paKAENB6UdB1oyCM0AJjrSY4p2eM4pCaAExxkUlL25pOtABRR2pQATigAoHNJR0oAWnHimjpT6ACj8aKKACiijigQUUY70Y4oAO1FHbFFAAaKKKALVurfKqj5pDj8B/9f+VbBlMVi8ucZXYo9vU/lmsaBs3Ue48KufyGa1r7dII1A2qUD7c5HIzXl5g7JLuengFq32IDtis/Lwc8kk+46/zrOmYYCDoD0q3MWWMnPfHPoc1nMMdq2wtJRjYxxVRykevfC2+ivfCOr6bdgyraJhFP/POQ5I/BkJHu1eh6PKV0G2t2K/IoiYfT/wCsRXinwtuJIfGk0JG61kspXuQD/Ag359zkAfjXpXg6/wDNtpYpWAkldp8A+/b/AICR+VfJ5vS9lipW2ep9jklf2mGinvHT/L8DrbeTy52HYHOPauu0uUeWNx7Z4FcPLII7gMp69a3tJvjjuMZ4J6189iIn2eDqrQ9EsptpAL8tg49K2oZcpkYI6Z9K5KxumKBiQQAO3Stb7cqKTuHI7V5j3PUbTRo6hqK29sSxUcZ25ryHxbrK31+lkpwsjYY+w5NdTrmoPKDEhJ9+eK8o8RTyw6rHNEu8ITkeuetdOFhzSueZjKvLGyNWe2WG/hkbACc16V4Su7WZE+ZWKgZ5HWvBr/xTfArCkEcmBgea5Q/TpWr4V8UzxXquEktpieY2fcG+h712VcNKULnJQxkIVLdz650LUbO2yZVyR61Bq2tWL3RETKvsDXkth41DTokj/fHao9cn8R31y9v4dMdtKwG66mTzCuf7qnj8T+VcHLNrkeiO9+zUvaLVnq8EumyRebJMo3c7RWdqSW97NHBa/MZAdwHpXkdr4G8YyXcGfEut39wTl2mmEUX/AHyBjFe1+G9Jj0XTAJXNzeMB5kp5A9lz2/nUukovR3H7R2u1qcFe217o7CVw5iJxk9q0tK1ZZCDv4HQcYrstU0yK+sykoGGHTHSvKNcsL3wzfGVQzWrHIIGcVm4WehrTr30kek22qcDYcDscfp7VZkvspnII9RxXnGl6/DMBIZM598V0KamkgGGOT71DbW5slF6o2Xu859PrVG4vcnjpj8qz57xQANwx0wTWTd37mUonPbIpJXHKaii3d3QlnO3oOuagmQJCSxwu0jPT60+zt32BpR7kVl+ONQXSfh3rmpl9hgsZWU9MMVKj9SK6sOuaaijysXO0HN9Dzjw78b7ODTLq5vA8doLl0WQDIHzNt6ewrZ8OePV1/wCGfxS1PR3nja1totQhnCf6uTzFjBA9wTn0yDzivlzRdSig02+0i8QLDMAN7LzG45B/MV3WjeKbDQPhhe+FNJunnvNYmjk1G52FEWKM7lhXPJJIBPbAA5r6F5XSp1HJJ7/Kx8q83q1qSi2lp87/ANamTJGWt5HmkZt7l2cnJznkn61kSK4uG3cjIwRxkVt2N4lzMVljKq3r0NVtSszbyrBFn53yvPbGTXsQxPuyjLc8eeG96M47GfqMrQwx7e+1vqP8g1zsqbJAo6DIH0ya3tYMgkjiaMgKVAOOvGT/ADrEmbcG45Vs/nXv4BWpo8LHNuoyKiiivQOECKTuKWigAopOlLQAUmetLSZ5xQAvFHekPSl7UAFJzS0nUUAAJ6009aXpSc8CgAJyaSndsim0AFHFFFAB2zRR2ooAXvT6jp2CQKAHUUg6c0tABRiiigAooooAKKBR3oEHeiiigLE9uA820kAFSCa1blshDgABVBA7f5yKxo2KsuOpYCtoqJRMM/dcr+QGK8zHL3ot7HpYF+7JdSpfZUYzwcGs8nPXFat8oaJG7kYI9KyTyx4xit8JLmgvIwxcbVGdP4Cv7ey8ZLHdypFDe201i0rnAjMi4Vic8Ddjk9M5p+j6lrPhbx5bWVwZvKt7sJJCRkbCcNg+mDmuU7YqxLqOoS2q20t5K8SrsUMc7V7AHrj2rHE4L2k3JJO6s7/g195thsZ7OKi21Z3VvxT8tD6Mu52inaJ+SjEA+oqxZXwVxuOPWsPR7v8AtjwXpeq5y8luschz0dflb9V/WpBIQMgEYOK+CxFLlk4PdaH6Ng8TeMZrZ6no+naoBFuDcj8a1JNXygIPPtxXnlhdTBMAE+tXoL/zb1oXJUL1JOPwFeTOlqe3HFXR0lzMZA0h/i6AGuU1S0WUs2M5OatXmrRq4iDg8dBUayrPGCRW1KDjqclWqpaHJ3WnhiVZAR9KgtNBuLq5WOGMgnpiu1+wbjllxnp7V0Xh7T7K3u42mkiXnoWFbSxDgtDOnhfaS1M3RvBmti2jlub5ti8gBRux9a9R8KWkQYw5ZXz0fkn8a0Zp7FbBEtQsoA/hIJxiqtmyWcpuri5jtwvXe3Oa4JzlNnpU6Fo6HXra4XPBIGeamjKhTuGCeDisT/hLNA2D/icQ7vTawz+lTf8ACQ6LKu5dTt/b5qGrGXJUtqjQmmGwKpJA5Oa5zWkS6g8uaMSK/YircutacoBF/bk+hbrXE+LfGWkaPaPNda1a2y9suCT9B3rLllKVooq6gryOP8R6XNoNx9vtFlFqx+faM7Pcj0q7o+qXDquctkZDdc/So/DPiG68SXzWl1bo1rIP3cxQoWB4OQa3/Dvh9bOOSJgWijd/Lz2XJwPyxTqvlXLPcKUnJ3jsSDzJSCByRggGpLO03XO+T5iOlaLQRxAEKM9hU9rAQu5jy3brXPzaHQ9WKFCoSABxXkn7QWriw+Cl1bA/PfXMVqMnqN29v0SvWrpxHERx1r5l/aR1z7Xqmj+H4pAwtonvpEB43OdqZ/BWP4162T0uevF9tTw88rcmHku+h4aizPGBcDJc/Lnrir5mZYlcbVcZwPUcVRjfaiI45I3MW7fj29aWSQPKJo3DqAFUdD+P86+1krnwcHY6OxuC1sGRsDcHCnt6itq2VtS1M3GwMqDCr2zXM6Pb3E0hUkrvHU8BR6/lXSWtxZ2k/kozoFO0sOTnvxXBVVm2j06MuZJPYZrOni4ieSKHEy5zluo6kD0rj5LfajFN24nGxhgjHWvQ5IHnuRcQN5sQ+XKnAb3IPQ1zOuWcaXMitEyMp+63BA9jXr5bi7rkueVmWEafPY5buQRRjFWZUKjDglegbuKr4wOua+gTueC1Yb+HFOo96KYgo7UUUAIRRS000AB9KAaTvml+vegBc59aOtM707BNACnpTQeevNO46CmdDQA/selN4zQKCMUAJRRSkHtQAlFLjnmk70AKOtOHJpgNPHT0oAWigUUAFFFFABQfpRS0CEooooAKBR1ooGPjOJF/3ga0o7hY7kluVZju9xnBP8qy1yJAR2INTlyYlbHKux/AmsK1NT0ZrSqOGqNee3Y2zAEE4+U9wR0/OsSTLSbwuM9R79629PmSVBCTkgfLk847f5+tUL+ArdMuAAelcOFk6dR05HbiYqpTVSJn4NGKd3pDXqHmnqnwp1bzdLv/AA/K+TEwu4FJ7HCuB+O0/ia7R02sGHQ8GvCvD2rXGieI7TVLcbmhf5k/voeGU/UZr3xZ7W8so7q0cPBMgkjf1B5FfFZ7hXTre1W0vzPt+H8WqlH2L3j+Rt+GjCbtIpR3rW1zw9s1KWW3AVZx5iP6HGCP0FcbaXT2lyrBsYPWvSbDUo9S0kBirYA+oNfJ1lKE+ZbH19FqcOVnhmvahq2g6h/pdjNPDkkmHrTbH4hC6A+woFC9Q/UfhXpGvaPDqKs7DMi52j1ry/U/Clobg3UNsqjPzrjH5V62Hq0qkbSWp5VSjUpzunobC+JdQujvlu9qkcAHArTguEdvnuXLeobr9DXPaX4X0i7lRDNcRZOOJmGK7bS/hxpsoBi1PUEHGMzbv5iprOnE9vBYerUV/wBR9hq13bX0JS/nT5lBy3bPeuiOpwSsZGm8xgxyGb/6/XvUMXwkF2xWPWb7dsL5XbkAAn09q1NC+FGnIImuL69uvMAOZptuenUL9RXG5QeqPXjRmtH+ZWn8TaZboLeSSJCOo4JP1qhJczXz4stLvZw3R0iIH5nAr1nS/AOi20a3T/Y7dNoXeVG7aCfbpUOozWENysGno0rD5TltwP8An0pStFXHCMZNxPK5fCOsXkiGdWs4z97M25yO+AOAfzrr/C3ws0Kwuxq93ZrdXrDEZnJlKe/zdzXR2Vg0shaQZYnkjt7CuysYEih3vySAa5quJlblicWIhTT0VzjW0GDSnMywhTnIC44zV+3MSWWFGDitLVS0+7AG0dK52a68slB972rz5vmZMNEWFUzXAGBjvU8v7tTjj2qnFcEHd0z1NU9S1MIrKDg45xRGN3ZFOVtWVtRvVDMxkCBQcknhQOpNfEnjjxU/if4i6prkeWtpZdkKntEnyp+YAP417b8b/Hr6R4YOh2bst5qSlCy/8s4ejnPqfu/nXzVEwHzI23HqMivtMlwfs6bqyW+iPg8/x3taioxe2r9S/qCs7kLkZIZgO/HH4VHp8bXE6wxqxOenqaRLjzJQqkNgBQMnAFa2m+XbieeNVVlXBc8cnt61685csbHiU480rmteyR6XoUVpbzBrl8PPIOcei/y/OqMc0lxIJ0PzkAlc8n1z71Se4EkJllQtliWJ6fWpbJJbK8julzLbyHBJ/kfesOWy8zqU7u/Q7fSb6KW13Qud4GJoD1+o9a1b6307WtDAhUNcQg8H+Jfb/Cua/c2c8d5bk7SOCPfsaux3ptZlltuWYblI/iHf8R3rkcXCSqU9z0IzUounU2OTv9Pe0ctGS0edpV+oPvWQ67SR+leha3axX+mjVrKMFwNsgU/e+o7GuKu4Y5EWSIYB5H+B9DX1OAxftoJs+Wx+E9jNpFCijocUV6R5wUUUUAFIelLRQA3OTgU7ikxz0oI79aAEI5460Zwcc0o60fSgBp4pKVhSUAOHA56009zTvyppoABS9+vFGMGjjvQAueM4oyMYPGaB096Byee1AAAOtOAoooAKKBRQIKKKKBhRRRQAUUUUAIPWl70nNLQAd81Mj5BHXqcf59v5VDShscjtSauF7FiGRreYMrdO/qD1/wAa1dQXztOW5CgkjLAdiOuKxRlhkAe49K1bGSQ6XcIeseGXPY9PyrhxcLONRbpnbhZ3Uqb2aMgj0bP86MdyDT5giyBlG1W5B7VHz2712J3RxtWZJEMnjkngCvQvAfiP7K39jXko+yyP+4kY8JIeq/Q/z+tcFBEzYVRl2BI+laSovCYB8scqOhY15uYQjVpuEj0cvqTo1FOJ7WxGM8jHrV7SdYksbsRs2UY9a4Tw14nF2v8AZmoOTcpgRzH/AJa/7J/2v5/WugLEEZ4INfDYjDODcJH32GxaqRU4s7SS+V5t4b5SeRWPq1sjkyRYKn7w96o2t223aWJNa0QE8JA53DpXJGPs9Tsc1VVjmjbEP5kJK46Ef1Fb+iazdW0qpIfMTpkGmSae2cKCMfpUK6ZOzg7P+BdCK1lUjNWkdGGrVKEro9G03xK8TRuHcFQATk9Of8atwavcLAqKxBQ4yG7f5FefxaLqJH7q7mXPoe1atr4bv5eZ7y5cem4iuRqK6nsLMZP7J2a6m0sYjlvNqH+BWJP4CtnS4Y25VSqk9/vH61z2i+H2t1AXgDqe9d3p2neSgO0lvWuSrU6IJYic12L1pbhcHAGKvySYgI5wehNLGiiMHGPw61WupsDAYgjoK5zm3ZRu5MQnk9c4rmZcvcE9PStTULsE4B56fWsSWfymJLcdyaiO9y3oh1zcCKM4YgAZyTXM3N3JfXbWtqc95JOyCjUdQmu7v+z7Ebpn6nsi+p9q1LXTYtP05YI+SeXc9XPqa7IRVNXe7OWpJ1HyrY+YfjyqR/ECyhBPlx2Kr9Muxry2dfIaPOAjDJ2ivSfjwxHxWZCMqtpFtH1ya89ghE9oJJclV4b+hr7nA6YeDfY/O8x1xNRLuRhGEamNRuK5H+yPWpbkvDpkSK5KuxJ/2j6n86ne3e2TJUZdOvqT/Spre3XUtOkX/nk2B7ZHB/SuiUrWfQ5oRvePUqWN8gKwXCnaRsz2xmult44LSzKSqJbVhiRAeQD3HuK5U25iWDHEvmEHvith7/FxsVDlBnaD1XuKmcU9i6U2tzUBeyIs5nE9u4/cy+o9D70iXMkUoi3kx7wUJHKN/h2rLN2ssP2EnMbfNA/oR2qSK5+0wZbiRMBhn7w9a57NHWpJqyOl06+ZJ5o2G0SDIHY//qrI1WJI7x3jUBTgSKO/+0KvOnkkMDuVUwSOxIpNURLjSLa8CYaMmGbHcdjXXhJezqpraRz4te0pNPeP5HJTKVlZT1VsH3plWLuPbJvJzkYP1qvX0sXdHzklZi9qSjNFUSB6dcUlLSY5oAKRh70fxUmT6UALz68UnbgU7PHSjFADee3NB460pHzUhoASilIApAMmgBzfepD+lOIyetAHGDQA0cGlHH40mfanD1oAXoKKKKACiij8KADpRR3xRQAUUmPTil+tABxRSe9LQAUd+KKO1AmFFHQ0UAKCQcitjThnT7p/WIce+8VkIm9gvQdz6VvLsh8PTyqmPNk8uPPcKOf6VyYt+6o92jqwi95y7JmKhXyyM8Zx9PQ1HuYZGMdjR0dgfXFO3EyAhck10WOe72LVuWWUMm4lU6/WtiO1aKyR1Y7iNxz3NU9PglKtPKdsa4zn+I+lXr25CwFgWIxhT0/GvDx1bXkie1gqKtzyMm9n8mDyYm5UZYg4ya6vwp42W8CaVrc4FxgLFdMcB/RXPZvfv35rgLqYNKVU8nqfSqLHygcEhq4nh41I8sjqhipUZ80T6JhYKxU5HatjT7gxyjB5Hb1rnUuVlsLS9bj7Rbxy5HqUBP61ftZlZQ4bnvz1r56pS3R9VSq7M9AsraK8iV9oz6+1bcGjQKVLAf8A6q43R9WEBAY5B7V3+mzieFSuGA9sivHrRlBnvYblmjRstItiMCPJPGOa6Oy0ezG3MPJHrms+xIRu3HJ9q3LadR0YkAHpXMnfc7HGy0NG30mzSIFYgp68ACtL7EqoueDjg4qpa3SCPdnvnmrMt+HO0HAzwDzWr5Ujlkp3sQzMkcZAHSsO/lQ5ORnr1q3qN2oyvXtya4rWtVW2RiTgDPeuaXvOyNYrlV2NvryNS5LdOa5HUdXmvbk2dkmZO7dlHqap3Wr3OpObezXapOGk7D2HrW7oeiiKJdyHJOWJ5JP1roUFTV3uc7qOppHYs6FpCWdozklpHO53PVjWlOo8rd0wOK1IrYRQ4AwveqF980TbB8voKx5nKV2aqKjGyPkP45ox+KzszYJt4iv0wa42xEEdq8AIMiHk+hPr+teh/Hyxf/hZthN5Z2S2K4OO6uwOfzFeQpOw3MCQZWy1ff4Jc2Hh6H5xmD5MVUXmbrKRpkc1x8yqefXB6irPh6zMF4sDHImLHP8As9jXP3WoNPbqh+4zZZR610WjziO4t5HcGTyiuAfu8/4VvOL5TmpyXOrF/U9GSPUop4fmQgufcDp+OeK5q4lWHVjlTlccGu1mvlSZdoyu0kkc856/59BXI3caXPiKVx93eAwPUAHis6LdrSNq8Y3vHqUJG/0iSJDxu3p/stVm2b/Sg4GQ46VFeWr22puD8p4zntnmp9OQuXLD7nzfh1q52tcmmnex0TS+bpbzJkAoAR3BFSpOh0+4t5FyGAPtkf8A66qaWvmWEkTsMFtufwzQsufMZhhAdoHrV0leC8n/AJDqStN+a/zMe6RkJR+uwE/UGqdWblyWJbqV/rVavpaex85PcQ+9KKTANGKsgWiikHegBpJBxSUpznmkGaAHKcDk06m/wUA8UAOpDjFBPFIWoAQkHpQOtHU0AfNigBxAJ96bjnJP5UpznrQAMCgAGM0vGKMc9KO/tQAc0tIeRxSjpQAUUUUAFJnmgk9qKAFopBnFHUcUAGCaWkpaACl7UlB+tAmB4pQAeSQKT61JFGGXexwo/Wk3YErliytpLy4jgi4LHg+nqx+lXdWuIhcR2VuT5EA2r746n8wakR003S2dlCXE4wgHVE7sff0FYzPuZmPGeBXJFOrPney29Trk1ShyLd7+g3Ock1cs4POnijXhm4Ge3vVMc1e052jaSVeW27VravJxg2jGjFSmkzakWJpBaWzYt4/lMndj3NZGr3ANxtTiNBkVPDc/JI3PHyL+PU1m6kd4Ujp0J/GvnqlN82vQ92FRcunUynlAfOMnFVy5dtx/AVNcRkSMq+oFNkCQKEOGlHUdl/xNbQjdXOWpJ3PcNCk+0fDXRZ88i2Cc/wCyxX+lOgupbeUMp3LnlTTfB8LSfCPSpAfmxKD/AN/GpzJsPH6ivnMRaNSVu7PrcK+ajFvsjetbpWUSwMSByVPVfrXZaF4h8orGX6Y6mvK1aRJQ8bsrA8EHFbFpq3lkfaYzuHG6P/CuCtSU0enh8Q6bPeLDV0ljV2f5hzmtaPVFLYEnbHWvELbxTDEgCz7fZgRV5fGipwJx+dedLCS6HrRxsbantkWr7Y8FvbrUk2uwpCSZAPYGvFE8aSsNsTMzdhThrGqX7jaSi1Dwz6sr65Hoj0LV/FUVuxCzZY8gda5K4uL7WpiJdyRH+HPJ+ppNP0syP5kuXY9Sea6ew0xQRtUgdyam8afwkPmq/FsQ6PoscYUbQAO3oK7S20+OOJflAI6ZFGn2SKq7UGf7xHNaxjEScE/U/wCFc8pOW5tGKjoZlwCIwp6e3esW5BZX3AAe9btyVLHgjjisO/8AlhcdSeKUdxyeh84/tEWbrY6JrcYI8qWW1cj0YBl/9BNeJC2TUbTdGFSUchh0Y+9fT3xX0Y658O9UtgmXgi+0xeu5Dn+WR+NfM+iITa7icckD3r7/ACGqqlBU+z/4J+dcQ0XTxPP/ADL/AIBhNlHIYYI7H1q9a3jxOrhiCB1qfWLE7vtcY4Y4f2PrWawKEbgQDxXqVadnys8alPqbtnqbvJKzEDcpUZ7Vf0W1F/qr3jL8kQzKp6E9q5eKcLwVyMYA9a6DT9S8lI7RPk3sC+BjkjFcs4tJ2OylNNq5LcxtfXU8yqSMZDH34H6Cp7W026fcTdFZljGP1rbsUtZrFdpChzuORz6KP5mrV7awxT2umWy8Zy/6f/Wrkc7Ox3xhdXOft0YRyxxnBBz+f/1qW7RAoXcBlg2BWrNafYmk3DBYlvz6Vzt1cb7whSCqdfrivSwcHUtbZann4ySp3vu9DNnbfO2OBnpUdOYg885NNr6FKyseA3dhRRRTEFHaiigBDTce1PpDntQA0+9AHy04nI6UmaAEOcUlLnIxijBoAO1KPvU3vSg4NAC4zzScjr0pQOKX8KADrQB+FGOaM84oAPwoHSlooAKKKKACiikzigBe9FNzkcUuOPSgBaTNFL3oABRRRQAozwcCr9iqeb50x3Kgzknp9Kzx16VN5jeU8YPGMnHes6iurIqm7O466uHuZy5zlj0/lUTgAhV5x396TOB/tfypO3WrUUlZEybbuxUyDVyMFIX524GBVINg5qcSnyVJJJzyKxrK6saUXZk0YdQMZwPm9s1Wnb/SGQ/dYZxVkOVZQTx1pZ4oYI2up+dvKp6n3ryqtNynoelTmox1Mu4cWsO4jM7fdz/CPX61ldTmnzStNM0jnJJzW5oOmJKI7u4Xh5RFCp7n+JvwH6ms5yVOPoTGMqs7HtHhmD7H8OtLtWyrrbhmU9i3zH+dROu5j79K0FuFNuUAAXgKPbFUwME/yr5etLmk2fa4eHLBR7FN1Knr2pVOAM9fpVpogwJxUIQhunFY3N+UcEzjHX0qxb2xdxkEn2pYYdxANbNlYsWGAPesKk7G9OFyfT9PBZSwOK6/TdOUgAKOfeoNOsAEXIGTjrXV2VqFiBI59q82rVuenRo2H2tkAoA/LoBW/YQBSoIGM/nUFrAGACJj6f8A163LGzCMH4z3JrkbudVrFq3gdTkkLnnHSrLpu5YVIFCoo2nB6cdarTyMjYB+oNJiWpRvF2KWJ59KwNRyW2nJOe1a11cGRsEdM1lXKiVsg5I5oiwZwvjeWOy8F6pPJgYgcfiRivlS3iCRKoAPAB7c4r6N+L9y3/CJ3FnE2I4086Zh6Fgqr9SxA/P0r53ChU56dK+64XovklUZ8HxTWTqRgugeUrqVdQUPBU9CK5/U7NrOTDZe3bhXHUH3966PI7dT3oKxTQtDOodH6ivqqtJVF5nykJuJxSqVZSfunkEVbikZpVZT824VZ1HR57ENJEDLat/EOqex/wAapW4PmBDwT90+/avNqRa0Z10n2Og0/U2juVwwKqc4+nSuj0K6e61qW7nJI6VwttvDEAEHOD7AV2+jCKPTWRiRN1I/vD2+lefWgkz1cPNvQv6uXNxG6Z+bkE84wMVxM+1JWZAQGycHt7V3scyXtmYgA0qg8A9QR2rjLu2aF2DZaJ+VJ6j2r1MrmknF7nnZpBtqS2Muk5zUrpsQjPOc5qOvdR4gmfalpPxoBOaAHYyPekpQfWjvQISkbpSmkP0oGJjgEUZ5pcUmOfWgA4/OkJ4p2BSEADrQAmOelJ0PNKCRSUAL9DSjp1NNpwI6dqAFz6UHmjIoHTNAB0paKTB5oAWk9KOaOgzQAh646YoweuKXIoyO9ACDril4peKKACiiigAooooAUHBzQMBvboaSiiwg6UUZ45p0cbyfcUn+VK/cYi8cmp4t0jEBd+e3YU1YolJ8yYYHXbzSvdAKYYV2oevqfqaxqTi1oaQi73LcezYqLguvVuwrH1W7aWQRKTsXgCrU0n2e1IHDN6Vjtljk1xz8jpRHHG0syxIMsxAA9TXpV3pP9l6rpmlgEfZrMOfd2OSa5vwHo7at43sYiu5FlDN+HNekeL4BH8R54yCD9mj/AC5rxcdUt7qPXy6ld8zJrSdmjUEnOK0kG7vWPbAgEDtWtbncQM14FR3PqaKsWViyeopTbZ5ABqxApZhzxVwW5JyBzXI52OxQuVLW3YuOD9a6bTYCrKNtZtpbuJBwea6vTrfABxn6VzVqh10aeppWULHAEbH8K6e0tSEBYKFIHpmsyzj6A5x7mt2FSAMMPr3rzZyPRjFI0bdAoXagyO7Vq2+R0xWZbArgE4rXtz2PAqUEiUblHTPvVC6lTuBkccVPdzqiYDDOOtZZzLJ0OTxk0MlEDgs7e/Sqd/5UNs8pzwMYHJJPQAdyTWuYBGdxOSevOKueH9NiltrjxfqAVdN08sbUN0mmXrJ/up0Hq2T2row2HlXmoo5cVio0Kbmz5k+Pkk2inSvCczg6hP8A8TLU1B/1ZwVhh/4CC5P+0TXiucjGfzroPHXiWfxd8SNW16eUt9onIiyeiLwv6DP41z74VdoJxnvX6ll2HVCioI/LsfiHXquchrHqOOtIT8uRS55wQTntSDH/ANavROAljnaOPZwyHqCMg5qlNosIUz2e4Yyxh64/3fb2qwDtBz/+qpIptsoYngVlVpKpGzLp1HB3Rk2aFL8bwHjlHDL39RW8XBjjnhba6HsevoahMlob47ocYIYMnHvmrtrFbzXbgOpjbnDcFT/hXj1sJUg72uvI9ahiYSXLezJIm8u6W8tsRsT88Y6Z9qLlVv4XaFcN1eI/zFRpFs1KSwLZ3Kdr/wAqgZjEn3/3o5A9eaKcW3dPVfkOcklaS91/mYV1bvC+xs7QeCRVStrUZWkQT7cqxwR6H1rIcBXIKj1Br3sPNyjqeFXgoyshnFFB57Ud66DEKM0UlAC0lLRQA0k4pB0NK3SlH3aAAYI6UHpSHge9LwVoAZRSnGaTvQAUo680g6UvegBen0pc5Xmjgc9qQfezQAc9M0ozQD3ozzigBaTFITzxzSjgZ5oAMCkxljmlJ+tIfagBaASRSZzxSjgYoAWkPT0oyPWpora4n/1ULsPXHH50AQ55xS1fGmBRm5uY0/2U+Y/4VIE0+EDbF5h9ZD/Soc0ilBszo45JWxHGzH2GasLZMvzTypEPTqfyqSXUW2lIwqj0UYFZ0szvkHvWMq76GipLqWnuLOAfuoTI395/8KrSXM1wCS+1B1xx+VQrjBBOPUmmk9hwo6CsZSb3NEkth5ffgLwBwBU0YwQWqFFGMmnOxAI4FIZDcu0kntUWzCVMi7nB7Vp6VprajrlpZKM+bIFP06n9BSk7JtjiruyPTPgzoQXW1uJF+fYO3c1v/FDTGsvibDJtwJbKNv1Yf0rofhrpIttWUlcbnAHFbPx00gQeIvD96FwLmzkhz7q4I/8AQq+Vxk225H0+Agk1E8utoSQOMZrThjx26UywgJxkcCtr7Fsg34JNePUmfQ06bGWmCw6c1u29sCBgVz9q3l3exs8122nWxkiDYyMVx1pWO6hG5Hb2wEgIFdBYogILDB6VXFqVIc+narcEZzlgevauKU7ndCFma9uMDG0Z7VoxFSQO/pmsmJhwQOnoasrOS4wfpXPI6UdDabTtzkemO1aauyxkg8/yrI0vdIMlc+tacmcbQO3Qf56UlsRJalaRvMf72amiiVRuJIPsKdBAWTzGOAOAT3qjq+oSwJFZ2ELXF/dOIbeFTy7ngD/H0ANaU6bkzCrUUUWLGwufFnimPw7pzPFEB5l9cp1hiz0B/vN0H4ntWZ+0r4xtvB/wlfw3pAS33xi0hRDjaCMcfQZr1zw5oNr8PfAcjTSrLfz/AL67uf8AnrIR2/2R0A9PrXwv+0b4tm8Q+P4rRZN0UAMhGeMngfoD+dfZ5XglTcYvd7nw2aY51m5L4Vov8zyAISVccD1oZuTj19KEb5MZx7UnQE19nBWPlJu7ELbmBx17Uqtlznr1pNuGyaANpO8fQ1RCBmbBIB60wuTxmlJJBH86iI53E/pSGLO6qyE9SuCfpUizFQDwRVe4XKRueoYj9P8A61RBsACgLm1b3zx7WyG29N3apJVS9Usj+W5JPPKn/CsgSFgOM/WpY5inSocIt3tqUpyStfQnu4ZI9N8uSLgLneOQT9axJCTjPpxXQxXZA4OM9c9DTnsdOuyN8XlueN8Rx+nStKSUCKt5nM0Vs3Hh+dQWtJ451HY/K368frWTNDNA5SeJ429GGK6E0zBprcZSUZz0NGee1MQtFFHegBD6UDpR3zQOmelAAeuKRvbpSjBGKQjA60ANpDS/hRQCDv0oooNACg8YpfTtSDnApen+FAAAPWjAFHUUdT2oAUAdaPrSE44FPjieeZY4xlmPAoAbgClRJJH2xqXY9AozWrss7GPkLNMByWHAPsKkW/kig2jCu33iAB+FZuokWqb6lOLR71wHmCwL6yHB/LrVr7Bp8KgzTySn0UbRUL3TyNksR9ahaQuOvtUOoylBFxbmzhz5FrGp7Fhk/rUE19M45c4qoeDjPNKcH61m5M0SQpl3KRk59qhLMrf/AF6Dwc4NIfm79KlgMYHORUeGd9oIHqfSpDknaOtOC7BhT+NSBE2MAAe1NHHbNTYHSkHBweaLDuKBj60jJk4I7flS7hjIBpVYs2fTtTSFckghHoTivRPhRoT6l4wnvBHlLO2Z+ezMdo/TdXDQplfmz+eK+jP2f/D3/FCaxrMiYae6ECEj+FF5/Vj+Vc2NlyUmdOEhzVEdf4U04Q61bptwFIJre+Pmj+f4H8O6ii/6m8kiYjsHjyP1Sr+i6W0V8szAAk56V0fxTsjf/AmdlXc1teW8ucdBuKH/ANDr5bEfBI+mwitUgvM+cbeyV1SRF+994DoD3/z71um3UxbccYxVS0VNPlBnOEfH0B9fatR50kBjVMEHaQRXz0pNs+sjTVjk5IWTU16kE4zXp3hyyM+n5IOe+K5STSWnZSg+bPHvzXpPhC3/ANE8pkO6scRO6Rvh6fK2yI6ftJTB5PU96d9iw4IA9811MlgCuR+NVLmDyiRt68YrjdzrTMJoggyoAz+lU/OL3QVSCOn41e1GZILQ5fpxnFZfh+JtQ1TI+4pxk07aXBPWx2+nRAWau4H09TV+KOSVt5RQuex/SpQkEEKo7jgdRVK91m3gHlx84GAD1JosRJt7Euo38Om6fLPLIoVFyea6L4V+Fn1G5HjfVoissqFbGFxjyYj1kx/eft6L9a4jwpo114+8WFbhS+iWbB7g4+WZ+qxA9x3b2475r6HYR6dpJRQF46DjFfQ5XhL/AL2S06Hy2c4237mD16nl3xk8Rpa6I9ss3lqFOTnGAOp/Kvzh1/Vn1jxTeX8rFvOlZkJP8PRcfhivqv8Aad8Vmz8Py2sMoE98/wBmXnonVz+WB+NfIYVWUhgPXFfXZdSveoz5HG1LJU0TqAF5peSRnGPWoY32NhicdA3+NT8Fc4x2wK9mJ5bFyDx6UHrnmo2yo45/CgM20gYqgGuSeufWmtggAnjtQ3Hc1FyM+tSwJJdptyuOmDmoONvH5YqxGdyMnByP6VVTgc/SgaHxs3+TTlOH5/Km7vmwAKcD3PPekBL5mBwcVKs7lgQTVQY3DBHNShsLgHp60xF5LlgcE5BPQ1bW5V18uYBkPUEAj9ayBISSepNPExH3SDTTGXZdL0u5OVjaBvWM8Z+hrOuPD9yoL20sdwo7D5W/I1OtywOM9fWrEd2ynqcdOlWpslxTOclhmt5Nk0bxt6MMU3dzXXLdrLH5VwiSIf4XAYVTm0XT7iMvbyG2bOP7yf4irU0Q6fY5wnNFX59G1C3DMYDKi/xxHcD/AFqjjn0xVp3IasIOOaXdnjpSY9KO1AhehPam07BJ6/nSGgBO9FFFAC9DQelJ0NHegB45HSjjPWkHIp3WgBn0Fa9qqWViHPE0wz9F9PxqjZW4ub5UbhB8zn2FWLyQPdHaOnAA7VlVlbQ0prqVpifOXBPJzz6CgsWOeTTJf9eFODhf504YA+bOKwNUBzTlYg46UoAz0/Wmt6/0oAVzn5u9NGQM5H1p6jcD3HvSFTinYBmBio2ZVAyQPTNSEc1XuYDIhx1FS9tAJiAFGOfX3pp4XIqhHcvCxSRcj+VXI5FkUspyKiM1IbjYdyRQFyP60cYzijk8AcHvViF2/jUsaAehqEZ3VchQn/69NAizCp29O2TX3X8NPCn9hfBrw1Zyx7JZtPS8mH+3KzSfyI/KvibR7Jr/AFmz05B89xMkI/4EwH9a/SJ7cJp+mLEm1Fs1iUAdApwP0rys0naMYnpZfG7bObgsfL+bHfitvXLH7d8INdtlGT9m8wZ9VZW/pUU8JSM8cV0WjQLfeH7+yZcia2ki/wC+kI/wrwakeaLXdHs0p8koy7NHy3c6QssrIy8Z59Kfa6e0UwimPyk/K59fQmugaFfMVsDJwat21tG2PNRXQ8HPSvknUex9/Gmm7ken6QqMCykr+ddbpNsttNuRQR05/wAKh0RYiskEuC8Zzubqy9j/AEq4+yKTdH8pH61g23qa2WxqPMFQ7j+A7Vg6jdxqGKsBjoSaivdTMaZAPpuBrltR1C5nBxkD1Jqk7kcljO1q/kuroW0PJZsDHetrRLr7BbLb2qb5f4pD61hR2bEmR8hjxnHIrZ0yNbf5fvN+oqp7aChudGjXsse+4uGQPnk8A/THWqdzaXGoXEGk6bGTcXcgiRT0PfLH0A5P0q9HInk+ZLJkBeAOwrvvhl4daV38UXcOGnBjtFYcpD3b6sefoB610YHCvEVEunU4sxxqw1Jye/Q7nwX4asvDfhu20y1GUgXLuRgyOeWc+5P9B2pfE18kWnzOzYwpreBWG1IFeM/Gjxfb+HvB19ePIMQws5HrgdPxOBX2KgopRifAObnJzkfFPx18Uf8ACQfFKe1ik3W9gvkLj++eX/oPwrzJAQMHjFS3l1NqGozXtyS000jSOT3YnJpg+7zyfavpMNS9nBRPFr1OebkOKZGCAfXNIjNGdrHr91jz+BpQx3ZBxj0FLjcCAMg9vWugxHHHT9aYwwvDD1qMsynB5Xsx7fWnMTs+7TATg55qNgNxOc04Kx74o8t88AmkAi9+PeoXykzqelTu8MA/0iZEx6n+lQPLFM++IkoR1IxSGL2pS3OF4xSD6ZFHHOcGgQijvzT2JxjPFN3DpxxSZOePzoAkTk5/+tTzyM856c1GCR2NPBLEcnIpiFGf7tOUc5JNIFzyM/nSTOYlAHMj/Kv+NMdyZZAGKrhsdTnpUqyS55fj0xx+VQxRBY1+vOT1qVWwSMfWmkK5et7hlPU8c5DYqPUtPi1G2a4twou1GTj/AJaj396rxsA3XtVmGYpIrKRkHNUnYN9GcrzjFKPetLWbXybpblFCpOCSB0Dd/wDGswmtkYtWYFuaTvS9eKTvQIKKKMUAFHelxxR3oAAcGgnJo96dGhluEjXqxAFAGnaJ5GnmTgNMfyUVRB3XJOSRnrV2+cKwjQ4VF2qKow4MvJPNcblzSOhKyGyEm6ft0H6U4EdM1CxJu5c9N1SqDjJPFIaHjk8GndRSKPnwPwJp4HWqQEdLu96Vhzk9KY2Bn+lMQp+6TUbAg4zUm75ePxpGx3557d6kZUnt1l5GA3aoobWWN8s2B6DvV/BAwuKbg55NQ4Ju4JvYaOn3qFA6Z4pcH2pMfvBxVAPGA3pWhBgKPrmqSRljnOfbNX4IyEBP8qaQHefCDTf7T+L+iKwykVwJDxx6D9TX6L3NiF0+yKDOwMv8jXwZ8DLRovF9rqRXP+lpGv4Asf5iv0GVfN0aEj2/lXhZjPmqNdj2MHHlgn3OT1G22RMSOK0vCbEShT0BBpdXhP2VsDpVfw3IVvgpPBrzup23vFniutWJ0vxPqOnMP9RdSxj6Bjj9MUlkWZcfw9a6b4mWn2b4pagwGBcLFcD33IAT+amuU3mOQYJA74r47Ew5Kko9mfoWDqe0own3SNKZikSGNx5inIP9PpUUF680e5iQ68MjdqhKk9XyB2zTZY12PKriORBkuRx9D7Vz2Oq424d3fHUnselVng3qWGCBgew9MmrEJlmUieFobhSQ6OMd+Md/XIwMVIYsnDAHHAAGB/8AX+pp7aEpqSuirEhUApwwP3h2+n+P8qmjttjbtufpxU8cO1stkr/OodUu1tbJ3ALSEYRV6k9gB61UVzOxM5KCuaOi6XceK/FtvoMO77KuJb2QHG2IH7v1Y8fme1fStpbR2tpHFGioiqFVVGAABgAVwvwq8IyeHfDAlv0X+0rsie6b+6eyZ9FHH1zXfzyhFx3xX1+AwyoU9d2fAZpjHiaumy2KGq36wWjnd0FfEn7T3i957WLRY5Tm5l3MAf4E5P5tt/I19T+M9TMVi8cbcngAHqa/Pf4veIDrvxSvtknmQWZ+yRlTwSp+Yj6sT+VephIe0rLy1PLxEvZ0m+5wqjPOcfSngE4PNNTr/wDXqYDI4r6NI8RsFA3d8kUhYdKQDdwetL5fGTVCEI4pHkWGFnYOyqM4UZI/+tSMeM5/CmkEkEE8VIyqNUmm4tbLIxw8nApsiX1x/rroop/hjGBVzYNo6A+lJn95wCPSp5W92O9ikljBG24pvb+8xzU+wD7oxipGzuPSmEgZGcYppJbC3A8ZHamkAZ/Ol3cYA9qQthc9KAG+tPVccg8fypucA/zFAwCOaAJgM8Dn3p4XkYpig1MBgDPXPNMQiqQeTUEGbq7MxztHC8dBT75/LtAq/fkO3j071JYoqoBjGOKfUCwOABnimtgcjNOdRkEHtnFRcgc/lVAOUksOvHarEfJPYgVWQ/NgjNWISC3v7UAh1/CbjRpkPLx/vAfp1x+Ga5jtXXrgyqhHytwcehrk2UxzMjfwkqfwrWJFRDTxzmkzzmnY703vVGYUfWijFADhg5pCMEUg+9mlzmgBSVq1YDbK856RqSPqeBVTBq4h8rSzzzI2fwFRUdolQV2RTSs7E880y2BMw70xmGKdaPiYY9a447nQyJmH2qX/AHzUgJ3c1C+Rey5PG8mnxsN34UICyik8+lTEcZzwajRvkHAFSYJXPetUSxr9O+Kp3U2xePwq4xGzrmsu6JaZAe5FTN2Q0i8uMDOTxTupOaQZ2Y60dCMUxCZzls/jikPHGaXPt1/SmsTuxSGNJxjFA+bp1ppPFPiPzcj8KkCxDkdORWjFvCY9e1U4Byp9a0Yo2lkWONcsxwAO5PA/WtFsB9BfCfSzaWvhtiuGnka5P/AjgfoBX2/YKToMR7jaf6V8saFpaaX4h0OwVcC2iSH/AL5UA/qK+qdLBbQR7IK+XqT55yke/GPJGKM3UE3xsKxtIQx6ns9627xWDMMd6yLbMerAkVz9jZHLfGKwxrWkakBxLbNAx90fI/R68xcbGCkEnPrnNe5/Ey1F54Dtrvbk2t0p/B1Kn9QteNPDuySAO1fMZpHlxD87M+1ySpz4WK7XRCrlm47859afJBHeWkltJwrrhsHB5pyIFycHHOKdnB4HvivOPXH2/mW9mYHnkuMnO5wOe2TjvilQksBgZPBz2pE3Hq1OVwR0xgUt9ybKKskLI6xockcdxWx8NfDp8TeMf7au4t2n6dJiIHpLP6+4TOfqR6Vy1wl1qmsW2h6WM3V0+xTjhB3Y+wGTX0n4Q8O2mg6Ba6bZR7YoUCgkcse7H3JyTXt5XhOeXtJbI+czrH+zh7OL1ZvwwiK14Hasu+nMcDOfTrWrcybItgx9a5PxHe+TZeVGRvbgCvpXofHrVni/xn8Yf8I54Lv9TDjzURliGerngfqRXwY7tNO0juWZiWYnkknrXv37THif7Vq1n4ct5spGTNMAfThc/jk/hXgCfSvVy6laHO+pxY6reSj2JETgZ6VL0GTx7UwNztxgUFj93rjtXrI84CTuJHSk3Ek9PqKUDpzj2oY85zQA0g5ByfxpCMJnit3wxfeEWefTPF1pdWyyvmDVrZ2PlcY2uuCNuec7TXY2XwO8U6uv2rw/qOh6tpjcpqFteqyN7FRllb2IrgqY+jSm4VXy276J+jOuGDqVIqVP3r9t16o8v7HaT9KcuWOMDPcVt+KfCes+D9Z/szWbYRTbd6PG25HGcZU9/fgEVhqcAg45rqpzjUipwd0znnCUJOMlZoRlycDn0FQkYJByD71YLCOEyHBPYHvVfJOS3JPWtCBufzzTWbmnEDsxqMnHH6VIwyCMdqlQfgRUQGTnsO1WIl4BHWhATxJ3I4qby+Qe3akRMD0HakuLhILd5G/hGfrVbaiKEj/aNTIH3IhtA9+prRCAINuAcdaoafCfL3v948n65q6zH7ue1KPcY07sDGeetNPzDtRnKk+lMB44PHvVCJAAAORzU0edwbuO1V0DE8k9KnjbawG7r1pjL6nfDuPBXHNc5qkfl6vOAOC24Y9+a6C2c72iHQj/AOuKw9Yz/ae4gjKKf6f0q4E1NihnHFIelLnvik6mtDEOaKKKAAetLSDrRQA/II96tXw8qNIh/AoB+veoLVPMvI0PTdz9KW9k3yu2ep6VhXeyNaS6lMsc1PbYEmTVUnB6VJE5BzXMjVjbhh9tlye9Og+ZqrztuuXPrU1qcgj3oT1G1oaUS4GSKkJFRRsSoqTAIzznNbIgjcnGf1rMnJN+gx/EK0nyB1NZjEnUE+tRUHE0guQKXaecH34pE5XqKUA59veqEM4HA/CmN05PtTz9TTH+lIZHn3qWNc+9Q854/Wp4uuT+FJAaFsg4/Ku0+G+kHW/iroOnlcrJeI7j/YQ72/Ra5C2wV4x6V7V+zjpBv/ixLflcpYWMr59GcrGP0LUq8uSlJ+RpRjzVEj3O4iMfji1cDBzmvo3QW36Uq5zlP6V4Fqkfl+KoXHGCP517x4b50+I9ior5eGrZ79T4ULepmQkdDzWC6EXW4DvxXR3qMDjHI4rEljKyZPXNQwiyTX7Rr/4darbgZYW5lUD1Qhx/KvDWXdk7flPTAr6K0ry5YTA4yjqUI9jwa8CvbM2l1LaSZDwyNGRjupI/pXhZ1DWE/kfTcO1dJ0+zT/r7jM2FQQ/B9+1NK4YZz61akQnjHHBNRFV+9xkV4Z9Nca5WMckA+mOlVbu6jt7VpGYBVGf/ANdSSyAtuY5zUvhnQn8YeMI7JkJ060Imuz2bn5Y/+BEc+wNdGHoOrNRRx4rEqjTc5dDvPhH4SkWBvE2oREXd6B5CuOYoeo+hbqfbFe2xhYIAOM1madbJbQqNoGB2GBViWavsqNJUoKCPz7E1pV6jnLqQ3kwUO5bgDPPSvMPFuurZaNdarM2FClYQe/ofxrs9Xujdzrp0J+8MzH0X0/H+VfN37SXjL+yPDsunWsoDBNigH+NuB+XJ/CtUnJqKM01FXZ8oeNNbk8ReOdR1Nn3q8pRCT/COB/U/jWIiA+n1qFc5xnIFWVGRnHNfTUoKMUkeFOTk22ShB2ppC85x9TSlmxyPfFMYsD71qQKzrg/yqMYJyc/SlYMXGeT6ilJ28jFAgPQjpXefDP4r6z8NI7mxh06PU9NuX83yDJ5bxMepB6EH0P51wDNxnofamtJlRgkEVy4rCUsTD2dVXR0UMROhLnpuzO4+I3xFvfH97Zz3FjbWcdqrhEjRQzFyCdxA7BQAPqSSTXExpuIJBqNSW4J/KpiTFCWB5PArShRhRgqdNWSIq1ZVJOc3dsZN88oQdE/nUe3vT0HOAaHX0B+tamZAwABwRUTYYg1I479u2aiwQOeM1LKQ9Bk9cmr0IwoyPfrVWBOc/wBa0Y8Bct0FVFEscxAjIx2rK1CQvLHbL0J3H6D/AOvVqWQmQqvb06Vnwt5+ovJ2Hyj6D/69TLsNGhb/ACxDqAaJJBjHfvSs204GBn3qDJPQ0wJA2QPelOADximKD37d6k5Oec57U0Aqt05z9acvJye3NRgAHk/lUinac9fp607gi5a4W4Q8YNZ2vIFvo2H8SH+Zq1GxL5U81X14M0kEuOCCP6/1rSBM9jHoPFFB5rQxDFA6UdqTtQMXvRR+NGcUCLdiv72Rz0VD+vFVpOZGU1Ztz5dlIw6s2P0/+vVNz+8ye9clZ+8bwWhGyA8801flPXipmKsn4VAx/CsiyKQjzj9Kmth8jfUVWZsyg1bts+T9WqIv3insaEXGBn61ITgYx7VCjcDmpCRk5rpRmyOQkKazRzfrmr0x4PSqKf8AH8P61lPoVE0V+7/WnE/LwxpF+4P60EjFaEkZyQSKawJXjp6U8kcnH6VGx544qWNCDBarUKAtmqq81dtwR3PNCBl+FTt9q+pP2WdI2aD4g1oqf31xFao3qEUu2PxcV8wwjcBzX3F+zzog0/4CaRMyYe9kmvD7hpCq/wDjqCubMJWpW7nVg43qXL+uwldaicg8mvZvCkm7SISD0UV5b4lt9t7ExB616T4PfOkxD0XFfPQ+I9mp8COgvUy7fXP51i3cXPet+5BO09iv8jWVPH8p4pSWpMGM0p/Lk2ZNeaeObD7P451DauBOwnUg4+8AT+ua9Gt2Ed2K574h2W+8sL0D/WRNE3uVOR+jGvOzSnz0L9mevk1X2eKt3T/zPMpI8SYxgn+VZ842kkfLuJIrcvFCqTycdj6VzOo3e1Sd3Qd+M18yld2PsebS5n6lcyIBDbI0s0jCOKNeSzE4AH1Jr3f4ceEx4d8MxW8oDXUh865kH8ch6/gOAPYV5p8LPDza14jbxJeITb2zGK0B6NJ0Z/8AgPQe5PpX0DbosEA7cV9NleF9nHne7PkM5xvtJ+yjsiZ3VExWVqeoJZ2TSvz6KDyT2FS3Fwd/J4rCVW1jxAEPNtbHJ9C3/wBb/GvWPCSuMnmGk+HLnU7sjz5AXY/XoB9K+A/jt4lfWvGotPMLKhMz89zwo/L+dfZPxg8Qx2OjvYpKEUKTIc9FAyTX54a5qj634ovdTYnE8rOoPZf4R+WK7MBT5ql+xz4ufLTt3KUac1ZTAGdtRoBjtzxUuCF55r3kjyBSwK/dwMcGmlgAe5PWlBUL3pjEA4xnjiqAaxGO/NNbduz+dO4xg9feo2LHikwGnk8/ypAMjcQeaXAHGadjLZ60gHog6kcd6ax8yQHHyqMD/GpJDtURj7zdx6U1c8ADrxxTATYAePzoZSUIwfxqRj6dR6VG74XkdaGBVckDn61GPmfJqaUqeDn/AApiLlsA8Z4rNjLVsnP61NcShI8ZxRDgLk1UuJC820Z4q9kBFPMY7Z5B1PC/WmWqeTHzio7n97dRwr91fmP1qyB0UdqzvdjFLsxJJwKfGpdc0LEepyPWp1BHAOPUntVAMCBRTs/L64oOCDgke9N46DH1qiRScZHPFKFBA6U0HPf8KduIA+tAyeAqJAGxjFR6zg6fC6/wuV/SnR53Ag/jRqKh9HY/3XU/0rSO4pbGDRRSHpWpgLjFJ3pfrSelAw70tFFAi23yWMS+uWqhKT6nir17+7ZFByFUD9KpOAcmuGbuzqirIiWQ9KjkNI4IbdTWbNQ2NIjJ+YVpQJiBAD1GayzWzwu1c8BQKzp/EypbEyD5cdKHbB6Y9aQPwPTtTHbuOfwrquZEcp+WqcXN8PpVxjkZNVYh/p/TtWc90VEvjpkUuMjOQMUdBg0gyeen0rQkawHtimnnrilOc8E4pp+lSxioRuPGavwAEZAArPQZbp9fatK3wAOSPfrTiI0It2flBJ/ma/SLwVpI0XwFomjhQos7GCAgdNwjGf1zX57eD9MOs+OtF0rGftd9BCQPRpAD+ma/SeyQEZHQ9BXnZnL4Yno4GO7OZ8VW+6SMgdK6rwa5/s9VPYVla/BuGSM1peFPkUDJ+leKlaR6ktYncMN0CH0Yg/iKoTxAhquqzeW4z2DD8KgdSQc9aqRgjAmHl3Oah8WxC48JxTZ5hmVyR2BBU/0q1qKGNiRROn27whew/eYwsQPccj+Vc9eHPTlHyOvDT5KsJ9mjx7WmWGB3XgYyBmuDitrrxH4kttE09j5tw2GcDPloPvMfoP1wO9dH401OK0snQONzD16V1fwe8KtaaI3iK+jIvNRUGMMOY4Oqj2LfeP8AwGvnsDhvbVNdj6vH4z2FHTd7Hovh3RbTR9Jt7GyiEcFvGEjX0A9ffufc1rSz/wAOeKjeRYI9veq2S53sQqKCzE9AO9fVRVtD4qUm3dlfVLlobbEfM8p2Rj39fwqxbRRaJ4faRvvBcknuaz7ENqGsG8ZSIk+WMHsKzfHusiDSpLeJ8DHrRfqFuh8x/tEeMDHoV5HHJia9f7KnPIU8uf8Avnj8a+V0XLjAwPavQ/jNr/8Aa/xFawjk3w2C+WfQyNy35cD8K4BBxkjNe5gKXJTTe71PLxlTmm12J0HfOT3p3IyARimrxknqeKCcHg+9egcY4YHbrTCOCT60zcc8detO9wTQAE9ST+FQsCAeKlYjGQahbDe+KGAgHTFTxAZJY/KB/k1Coy4wOPapJCoURDqeW5/SkAmd8hfGPT6VIDtHYU1AMdfpxTsYHemgHEZBJ64qNl+Xn69Kf15J5xxUTs2OCfehgV3X58jpT4EJPTgUcHIGKnjUDocAVNhkjHZACKoD7zSMTjr+FWLmQ7MLnFZl7Ky2uwcFzilJ21GkLakys0zcbiSPpVyMYGfbvVO3QqgwOlXUH4fWpQ2TDoD3/WgufTNNb2BOab94+1UiWPBOMnOetKBz8wwfakB4FOxjBzTAB13UoGcnbj6ikyQo7/jTcgN9eeaYE8ZBbpnFSXADaNcLg5C5/IioIzh8EH0zVhyTaTocco3f2q47iexztFFFbGA1T6mnU0EClzxQNi06Nd0qL6kCm1LbjNyvtz+VJ7XBbhfPumJ7ZqqCD3xUk7EsagGd1cB1CSDGcVVYgmrT8rmqr9azqbDiCjdKq+pArVfHmHisy2/4+4/94Vp5Bc57mlS6scxwLZByfbNKVJ5o2+9BJ3c966TOxG/FVYWP278DVxsHpVSJQL/r2qJ9Bo0ByM9cUEjrj8KBwv4c0hyW6YFaEjGPJptOYADIqPOWAPFSMkQneOMjpWlbruH49z1rPiADDIrSgGBxkcdqpCZ6p8A9PF/8ffD4ZSyW7yXR/wCARsR+uK+/LJNsQxk4FfFv7K2n/afi3fXrDctppjkNjoXkRR+ma+17fCqMV42YSvVt2R62CVqZW1GHzY+RTtDXypcD1q1MqlPrUdihSfjpXnW1O3odbCcheevFTbQRnHUVThY7FarkTblPPQkVRi9DD1aMiM+1V9DkVneB8bW+U/Q8Vp6pHugYHg1zemy+VqRjJx2rN7msXeJ4hZ+Gp/GfxYl0e4RjY6ZKTfZ7hWKiP6sR+Qavf7eIWkAUKAFGAAMAU/TPDem6Pe6ne2cW2TUbtr2dz1Z2A/QY4HufWq+ozgN5aeuKxwuHVGNkdGMxbxEk+hHIzzSZ6k1X1a4aMRaXCf3kmDKR2HUD+v5VbSRLOza7n+7GOAf4m7CsjS0kvNRkvpySznOTXS+xyLubieVp2lgjAO2vDfir4ph0zSb2/ncCO3jaQjPXA4H4nA/GvW/EN00dowBwoXHWvjD9ovxMfssOhRSHfdS75AD/AMs0/wAWI/KrpwdSagTOfJFzPAbm5nvdSnvLht808jSuT3YnJqRAMDmoY146VPjtivpoKyseFJ3Y8H5c54P6UY+XI5I4zTGPPWkB7g5qxDiAOhphzwB2pGbnBA5oU8YPGKAFbPGT+NMYn655pwI4OaAnI+nagAjxGheToOelRp8zbm6selLM4MixLnCnLH1NOVTjIxQA8ggg4/DvUmQy9AD7UifNkdcUZUHA5weKAAk5GKQhcZIwfeg8nofpTgBgE4wKGBFt+YDH41IBxgjikbG7jimM524B4xUjRFMRux26c1k3Mge+C8YQY/Gr874OT061jxOWuGc9WOaym9UiompDjaBnj6VNvKjk1TWUIv8AWnJIzHr1ppgWg4K4JzT13Fsjt0qFFHU8EVMDxwAB6ZqxEpHbuOaXkjj+VMDYUkjnqM0Atg85poLDt2DgDHpQevvSZ47daTBB+vpQIkTt6jmraZMTj/ZPX6VTVsd+lW4mHC4HPFWgOdozgZo9qMEjitzA/9k='; // Avatar d'Owni (même image que la bulle de Mes heures)
  // ---------- Guide d'Owni : présentation et prise en main, accessible à tout moment ----------
  // Même guide que la bulle de Mes heures : onglet « Guide » dans l'application, bouton « Guide d'Owni »
  // dans l'en-tête, et bouton sur l'écran d'activation (avant même la licence, pour savoir où l'on va).
  const GUIDE_ETAPES = [
    'Vos chiffres d’abord : onglet « Mon argent », ajoutez vos revenus et vos charges, ou importez un relevé. Plus vos chiffres sont complets, plus mes réponses sont justes.',
    'Vos questions : onglet « Money coach », posez-les une par une — une question claire sur un sujet précis vaut mieux qu’une longue question floue. Vous pouvez aussi y déclarer une dépense en une phrase (« J’ai dépensé 20 € au marché ») : je vous demanderai toujours confirmation avant d’enregistrer.',
    'Vos économies : onglet « Mes économies », comparez vos offres, suivez vos objectifs et vos pistes d’économies chiffrées.',
    'Votre abonnement : en bas de l’onglet « Money coach », la carte « Mon abonnement » affiche votre licence, votre solde de questions et vos crédits.'
  ];
  const GUIDE_EXEMPLES = [
    'Est-ce que je risque d’être à découvert ce mois-ci ?',
    'Combien puis-je mettre de côté sans me mettre en difficulté ?',
    'Ma paie arrive entre le 11 et le 13 : est-ce que mes charges du début de mois passent ?',
    'Quel montant d’acompte puis-je demander sans déséquilibrer ma paie ?',
    'Où part mon argent chaque mois, et où puis-je économiser sans me priver ?'
  ];
  function ouvrirGuide() {
    if (S.vue === 'app') { S.onglet = 'guide'; afficher(); window.scrollTo(0, 0); return; }
    S.vueGuideRetour = S.vue; S.vue = 'guide'; afficher(); window.scrollTo(0, 0);
  }
  function vueGuide(autonome) {
    const L = S.licences || {};
    let h = `<section class="carte">
      <div class="guide-tete"><img src="${OWNI}" alt="Owni"><h2>Bonjour, je suis Owni, Money Coach.</h2></div>
      <p>Je peux prévoir vos découverts avant qu’ils arrivent, calculer votre vrai reste à vivre jusqu’à la paie, vous aider à demander un acompte au bon montant et au bon moment, comparer vos offres (énergie, assurance, téléphone…) et vous proposer un plan concret pour remettre vos comptes d’équerre.</p>
      ${L.essai_en_cours ? '<p class="petit"><b>Votre essai gratuit est en cours</b> (10 questions incluses) : ce guide vous aide à en profiter sans en gaspiller.</p>' : ''}
      <h3>Le parcours, en 4 étapes</h3>
      ${GUIDE_ETAPES.map((t, i) => `<div class="guide-etape"><span class="guide-num">${i + 1}</span><p>${esc(t)}</p></div>`).join('')}
      <h3>Exemples de questions</h3>
      <p class="petit">Des questions bien formulées, qui montrent ce que le programme sait faire — sans gaspiller vos questions.</p>`;
    if (autonome) {
      h += `<ul class="hyp">${GUIDE_EXEMPLES.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      <p class="petit">Après l’activation de votre licence, ces exemples deviennent des boutons : un toucher et la question part.</p>
      <div class="rangee"><button class="btn" data-a="guide-retour">Retour</button></div>`;
    } else {
      h += `<div class="suggestions">${GUIDE_EXEMPLES.map((t) => `<button data-a="exemple" data-texte="${esc(t)}">${esc(t)}</button>`).join('')}</div>`;
    }
    h += `<h3>La bulle Owni dans Mes heures</h3>
      <p class="petit">Pour fermer la bulle : restez appuyé dessus, puis glissez-la vers le bas de l’écran et relâchez sur la croix. Pour la faire réapparaître :</p>
      <div class="rangee"><button class="btn doux" data-a="reactiver-bulle">Réactiver la bulle dans Mes heures</button></div>`;
    return h + '</section>';
  }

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
      <p class="petit"><a href="accueil.html">Découvrir Money Coach : à quoi il sert, ses tarifs, comment ça marche</a></p><div class="rangee"><button class="btn doux" data-a="voir-guide">Découvrir le guide d’Owni, étape par étape</button></div></section>`;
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
      <div class="rangee"><button class="btn doux" data-a="reactiver-bulle">Réactiver la bulle Owni dans Mes heures</button></div><p class="petit">La bulle se ferme depuis Mes heures : appui long dessus, puis glisser vers le bas de l’écran.</p>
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
      else if (a === 'exemple') { S.onglet = 'coach'; afficher(); await dire(b.dataset.texte); }
      else if (a === 'voir-guide') ouvrirGuide();
      else if (a === 'reactiver-bulle') { try { localStorage.removeItem('mc-bulle-fermee'); } catch (e) {} toast('La bulle Owni réapparaîtra dans Mes heures.'); }
      else if (a === 'guide-retour') { S.vue = S.vueGuideRetour || 'ferme'; afficher(); }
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
