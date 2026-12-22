// MONEY COACH — contrôleur et affichage (trois espaces : MON ARGENT, MONEY COACH, MES ÉCONOMIES).
// Les calculs viennent du moteur (moteur.js), la compréhension des phrases du dialogue (dialogue.js),
// les données de la couche serveur (donnees.js). Tout texte saisi est échappé avant affichage.
(function () {
  'use strict';
  const M = self.MCMoteur, D = self.MCDialogue, B = self.MCDonnees, api = B.api;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const E = M.euros;
  const auj = () => M.iso(new Date());
  const dateFr = (iso) => (iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '');
  const NOMS = D.NOMS;
  const nomCat = (c) => NOMS[c] || c || 'Autre';

  const S = { vue: 'chargement', onglet: 'argent', etat: null, d: null, chat: [], conv: D.creer(), journal: null, importe: null, offres: [], occupe: false, erreur: null, budgetDettes: '' };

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
    if (!S.etat.acces) { S.vue = 'ferme'; return afficher(); }
    S.d = await api.charger();
    S.vue = 'app';
    if (!S.chat.length) S.chat.push({ qui: 'coach', texte: 'Bonjour. Dites-moi une dépense, une rentrée d’argent ou posez une question. Je vous demanderai toujours confirmation avant d’enregistrer.' });
    afficher();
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
    const revenus = ch.revenus > 0 ? ch.revenus : (moy.possible && moy.entrees > 0 ? moy.entrees : null);
    const prev = solde && Number.isFinite(solde.montant)
      ? M.prevision({ soldeDepart: solde.montant, dateSolde: solde.date, jours: 45, recurrents: d.recurrents, dettes: d.dettes.map((x) => ({ libelle: x.libelle, mensualite: x.mensualite, prochaine: x.prochaine })), courantesMensuelles: moy.possible ? moy.courantes : null })
      : { possible: false, raison: 'Dites-moi le solde actuel de votre compte pour que je calcule les prochaines semaines.' };
    return {
      ch, mens, moy, solde, epargne, revenus, prev,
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
        : `<section class="carte"><h2>Accès réservé</h2><p>MONEY COACH est en bêta privée et n’est pas ouvert à ce compte.</p><p class="petit">Administrateur : connectez-vous avec la double authentification.</p></section>`;
      return;
    }
    document.querySelectorAll('#onglets button').forEach((b) => { if (b.dataset.onglet === S.onglet) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    const c = calculs();
    main.innerHTML = (B.demo ? '<p class="carte petit">Mode démonstration (ordinateur de développement) : données fictives en mémoire, rien n’est enregistré.</p>' : '')
      + (S.onglet === 'argent' ? vueArgent(c) : S.onglet === 'coach' ? vueCoach(c) : vueEconomies(c));
    if (S.onglet === 'coach') { const z = $('#chat'); if (z) z.scrollTop = z.scrollHeight; }
  }

  const ligne = (lib, mt, extra) => `<li><span class="lib">${lib}</span>${extra || ''}<span class="mt">${mt}</span></li>`;
  const optionsCat = (sel) => Object.keys(NOMS).map((k) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(NOMS[k])}</option>`).join('');

  function vueArgent(c) {
    const d = S.d, r = c.reste;
    const hyp = (h) => `<ul class="hyp">${h.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    let html = `<section class="carte"><h2>Reste disponible ce mois-ci</h2>
      <p class="gros ${r.reste < 0 ? 'neg' : ''}">${E(r.reste)}</p>
      <ul class="lignes">${ligne('Reçu (enregistré)', E(r.recu))}${ligne('Dépensé (enregistré)', '− ' + E(r.depense))}
      ${r.chargesAVenir ? ligne('Charges régulières à venir', '− ' + E(r.chargesAVenir)) : ''}${r.chargesPasseesNonSaisies ? ligne('Charges passées non retrouvées', '− ' + E(r.chargesPasseesNonSaisies)) : ''}
      ${r.revenusAVenir + r.revenusNonConfirmes ? ligne('<span class="petit">Revenus attendus, non comptés</span>', '<span class="petit">' + E(r.revenusAVenir + r.revenusNonConfirmes) + '</span>') : ''}
      ${r.estimationsNonComptees ? ligne('<span class="petit">Estimations, non comptées</span>', '<span class="petit">' + E(r.estimationsNonComptees) + '</span>') : ''}</ul>${hyp(r.hypotheses)}</section>`;

    // Compte et prévision
    const p = c.prev;
    html += `<section class="carte"><h2>Mon compte dans les 45 jours</h2>`;
    if (!p.possible) html += `<p>${esc(p.raison)}</p>`;
    else {
      html += `<p>Solde donné le ${dateFr(c.solde.date)} : <b>${E(c.solde.montant)}</b>. Fin de période (${dateFr(p.au)}) : <b class="${p.soldeFinal < 0 ? 'neg' : ''}">${E(p.soldeFinal)}</b>.</p>
        <p>Point le plus bas : <b class="${p.minimum.solde < 0 ? 'neg' : ''}">${E(p.minimum.solde)}</b> le ${dateFr(p.minimum.jour)}. ${p.risqueDecouvert ? '<span class="badge ko">risque de découvert le ' + dateFr(p.premierSousSeuil) + '</span>' : '<span class="badge ok">pas de découvert prévu</span>'}</p>
        <p class="petit">Fiabilité : ${esc(p.fiabilite)}.</p>${courbe(p.courbe)}${hyp(p.hypotheses)}`;
      if (c.solde.date < M.ajouterJours(auj(), -7)) html += '<p class="petit">Ce solde date de plus d’une semaine : mettez-le à jour pour une prévision juste.</p>';
    }
    html += `<form data-f="solde" class="rangee"><input name="montant" inputmode="decimal" placeholder="Solde actuel (ex. 850 ou -120)" aria-label="Solde actuel" required style="flex:1"><button class="btn doux">Mettre à jour</button></form></section>`;

    // Catégories et budgets
    const suivi = M.suiviBudget(d.budgets, d.flux, M.moisDe(auj()));
    const cats = Object.entries(c.mois.parCategorie).sort((a, b) => b[1] - a[1]);
    html += `<section class="carte"><h2>Ce mois-ci par catégorie</h2>${cats.length ? '<ul class="lignes">' + cats.map(([k, v]) => {
      const b = suivi.find((x) => x.categorie === k);
      return `<li><span class="lib">${esc(nomCat(k))}${b ? `<div class="barre"><i class="${b.depasse ? 'ko' : ''}" style="width:${Math.min(100, b.pourcentage)}%"></i></div><span class="petit">${b.pourcentage} % de ${E(b.plafond)}</span>` : ''}</span><span class="mt">${E(v)}</span></li>`;
    }).join('') + '</ul>' : '<p class="petit">Aucune dépense enregistrée ce mois-ci.</p>'}
      ${suivi.filter((b) => !c.mois.parCategorie[b.categorie]).map((b) => `<p class="petit">${esc(nomCat(b.categorie))} : 0 € sur ${E(b.plafond)}</p>`).join('')}
      <details><summary>Fixer un plafond pour une catégorie</summary><form data-f="budget" class="grille2"><select name="categorie" aria-label="Catégorie">${optionsCat('courses')}</select><input name="plafond" inputmode="decimal" placeholder="Plafond (€)" required aria-label="Plafond"><button class="btn doux">Enregistrer</button></form>
      ${repartition(c)}</details></section>`;

    // Opérations
    const derniers = [...d.flux].sort((a, b) => (a.jour < b.jour ? 1 : -1)).slice(0, 15);
    html += `<section class="carte"><h2>Dernières opérations</h2>${derniers.length ? '<ul class="lignes">' + derniers.map((f) => ligne(
      `${esc(f.libelle || nomCat(f.categorie))}<br><span class="petit">${dateFr(f.jour)} · ${esc(nomCat(f.categorie))}${f.statut === 'estime' ? ' · <span class="badge att">estimation</span>' : ''}${f.essai ? ' · <span class="badge gris">exemple</span>' : ''}</span>`,
      `<span class="${f.sens === 'entree' ? 'pos' : ''}">${f.sens === 'entree' ? '+' : '−'} ${E(f.montant)}</span>`,
      `<button class="btn mini doux" data-a="suppr" data-t="flux" data-id="${esc(f.id)}" aria-label="Supprimer">✕</button>`)).join('') + '</ul>' : '<p class="petit">Rien pour l’instant. Le plus simple : l’onglet Money coach, « J’ai dépensé 65 € au supermarché hier ».</p>'}
      <details><summary>Ajouter une opération</summary><form data-f="flux"><div class="grille2"><div><label>Sens</label><select name="sens"><option value="sortie">Dépense</option><option value="entree">Rentrée</option></select></div>
        <div><label>Montant (€)</label><input name="montant" inputmode="decimal" required></div><div><label>Date</label><input name="jour" type="date" value="${auj()}" max="${auj()}" required></div>
        <div><label>Catégorie</label><select name="categorie">${optionsCat('courses')}</select></div></div><label>Libellé</label><input name="libelle" maxlength="120">
        <label>Nature</label><select name="statut"><option value="reel">Réelle (déjà payée ou reçue)</option><option value="estime">Estimation (pas encore reçue)</option></select><div class="rangee"><button class="btn">Ajouter</button></div></form></details>
      <details><summary>Importer un relevé bancaire (fichier CSV)</summary><p class="petit">Le fichier est lu sur ce téléphone. Seules les opérations que vous validez sont enregistrées. Aucune connexion à votre banque.</p>
        <input type="file" accept=".csv,text/csv" data-a="csv" aria-label="Fichier CSV">${S.importe ? apercuImport() : ''}</details></section>`;

    // Charges régulières
    html += `<section class="carte"><h2>Dépenses et revenus réguliers</h2>${d.recurrents.length ? '<ul class="lignes">' + d.recurrents.map((x) => ligne(
      `${esc(x.libelle)}<br><span class="petit">${{ revenu: 'Revenu', charge: 'Charge', abonnement: 'Abonnement' }[x.type]} · ${esc(x.frequence)}${x.jour ? ' · le ' + x.jour : ''}${x.frequence !== 'mensuel' ? ' · ' + E(M.mensuel(x)) + '/mois' : ''}</span>`,
      `<span class="${x.type === 'revenu' ? 'pos' : ''}">${E(x.montant)}</span>`, `<button class="btn mini doux" data-a="suppr" data-t="recurrents" data-id="${esc(x.id)}" aria-label="Supprimer">✕</button>`)).join('') + '</ul>' : '<p class="petit">Aucun. Exemple : « Mon loyer est de 600 € par mois, le 5 ».</p>'}
      <p class="petit">Par mois : revenus ${E(c.ch.revenus)} · charges ${E(c.ch.charges)} · abonnements ${E(c.ch.abonnements)}.</p></section>`;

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

  function apercuImport() {
    const im = S.importe;
    if (!im.ok) return `<p class="neg">${esc(im.raison)}</p>`;
    const n = im.nouvelles.length;
    return `<p>${im.operations.length} opérations lues · <b>${n} nouvelles</b>${im.doublons ? ' · ' + im.doublons + ' déjà présentes (ignorées)' : ''}${im.rejets.length ? ' · ' + im.rejets.length + ' lignes illisibles (' + im.rejets.slice(0, 5).map((r) => 'ligne ' + r.ligne).join(', ') + ')' : ''}.</p>
      <ul class="lignes">${im.nouvelles.slice(0, 8).map((o) => ligne(`${esc(o.libelle)}<br><span class="petit">${dateFr(o.jour)} · ${esc(nomCat(o.categorie))}</span>`, (o.sens === 'entree' ? '+ ' : '− ') + E(o.montant))).join('')}</ul>
      ${n > 8 ? `<p class="petit">… et ${n - 8} autres.</p>` : ''}<div class="rangee">${n ? `<button class="btn" data-a="importer">Enregistrer ces ${n} opérations</button>` : ''}<button class="btn doux" data-a="annulerImport">Annuler</button></div>`;
  }

  function vueCoach(c) {
    let html = `<section class="carte"><div class="chat" id="chat" aria-live="polite">${S.chat.map((m) => `<div class="bulle ${m.qui}">${esc(m.texte)}</div>`).join('')}</div>
      ${S.conv.attente && !S.conv.attente.manque ? '<div class="rangee"><button class="btn" data-a="dire" data-texte="oui">Oui, enregistrer</button><button class="btn doux" data-a="dire" data-texte="non">Non</button></div>' : ''}
      <form class="saisie" data-f="chat"><input name="texte" autocomplete="off" maxlength="500" placeholder="Écrivez ici…" aria-label="Message"><button class="btn">Envoyer</button></form>
      <div class="suggestions">${['Combien il me reste ?', 'Est-ce que je vais être à découvert ?', 'Comment je m’en sors ?', 'Où faire des économies ?', 'aide'].map((s) => `<button data-a="dire" data-texte="${esc(s)}">${esc(s)}</button>`).join('')}</div></section>`;
    html += fiches();
    html += `<section class="carte"><h2>Rapport du mois</h2><p class="petit">Un résumé imprimable ou à enregistrer en PDF (menu du navigateur → Imprimer).</p><div class="rangee"><button class="btn doux" data-a="rapport">Afficher le rapport</button></div>${S.rapport ? rapport(c) : ''}</section>`;
    html += reglages();
    return html;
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
    const lib = { 'compte.solde': 'Solde du compte', 'epargne.disponible': 'Épargne disponible' };
    const val = (v) => (v && Number.isFinite(v.montant) ? E(v.montant) + (v.date ? ' (au ' + dateFr(v.date) + ')' : '') : esc(JSON.stringify(v)));
    return `<section class="carte"><h2>Ce que je sais de vous</h2>${d.memoire.length ? '<ul class="lignes">' + d.memoire.map((x) => ligne(`${esc(lib[x.cle] || x.cle)}<br><span class="petit">${val(x.valeur)}</span>`, '', `<button class="btn mini doux" data-a="suppr" data-t="memoire" data-id="${esc(x.id)}">Oublier</button>`)).join('') + '</ul>' : '<p class="petit">Rien en mémoire.</p>'}
      <p class="petit">Je ne garde ni la conversation ni vos messages : seulement les informations que vous avez confirmées.</p></section>
      <section class="carte"><h2>Mes données</h2><div class="rangee"><button class="btn doux" data-a="exporter">Télécharger mes données</button><button class="btn doux" data-a="exemple">Charger un exemple fictif</button><button class="btn doux" data-a="effacerExemple">Effacer l’exemple</button></div>
      <details><summary>Effacer toutes mes données MONEY COACH</summary><p class="petit">Définitif. Vos données Mes heures (heures, paie) ne sont pas touchées.</p><form data-f="effacer" class="rangee"><input name="conf" placeholder="Tapez EFFACER" autocomplete="off" style="flex:1" aria-label="Confirmation"><button class="btn danger">Effacer</button></form></details></section>
      ${S.etat && S.etat.administrateur ? `<section class="carte"><h2>Administration de la bêta</h2><p class="petit">Accès réservé à votre compte (administrateur + double authentification), contrôlé par le serveur.</p><div class="rangee"><button class="btn danger" data-a="eteindre">Éteindre MONEY COACH</button><button class="btn doux" data-a="journal">Journal des accès</button></div>
        ${S.journal ? '<ul class="lignes">' + S.journal.map((j) => ligne(`${esc(j.action)}${j.objet ? ' · ' + esc(j.objet) : ''}`, `<span class="petit">${esc(new Date(j.at).toLocaleString('fr-FR'))}</span>`)).join('') + '</ul>' : ''}</section>` : ''}`;
  }

  function vueEconomies(c) {
    const d = S.d, b = c.bilan;
    let html = `<section class="carte"><h2>Mes économies</h2><ul class="lignes">${ligne('Potentielles (pistes)', E(c.pistes.reduce((s, p) => s + p.montant_mensuel, 0) + b.potentielles) + '/mois')}${ligne('Acceptées (à faire)', E(b.acceptees) + '/mois')}${ligne('<b>Réalisées</b> (constatées)', '<b>' + E(b.realisees) + '/mois</b>')}</ul>
      <p class="petit">Soit ${E(b.realiseesParAn)} par an réellement économisés. Une économie n’est « réalisée » que lorsque vous l’avez constatée.</p></section>`;
    html += `<section class="carte"><h2>Pistes</h2>${c.pistes.length ? '<ul class="lignes">' + c.pistes.map((p, i) => `<li><span class="lib">${esc(p.libelle)}${p.aVerifier ? '<br><span class="petit">' + esc(p.aVerifier) + '</span>' : ''}</span><span><span class="mt">${E(p.montant_mensuel)}/mois</span><br><button class="btn mini" data-a="piste" data-i="${i}" data-s="acceptee">Je le fais</button> <button class="btn mini doux" data-a="piste" data-i="${i}" data-s="refusee">Non</button></span></li>`).join('') + '</ul>' : '<p class="petit">Aucune piste pour l’instant. Ajoutez vos abonnements et charges régulières pour que je les examine.</p>'}</section>`;
    const enCours = d.economies.filter((e) => e.statut === 'acceptee' || e.statut === 'realisee');
    if (enCours.length) html += `<section class="carte"><h2>Suivi</h2><ul class="lignes">${enCours.map((e) => ligne(`${esc(e.libelle)}<br><span class="petit">${e.statut === 'realisee' ? 'réalisée le ' + dateFr(e.constatee_le) : 'acceptée, pas encore constatée'}</span>`, E(e.montant_mensuel) + '/mois',
      e.statut === 'acceptee' ? `<button class="btn mini" data-a="realisee" data-id="${esc(e.id)}">C’est fait</button>` : '')).join('')}</ul></section>`;
    const abos = d.recurrents.filter((x) => x.type === 'abonnement');
    if (abos.length) html += `<section class="carte"><h2>Mes abonnements</h2><ul class="lignes">${abos.map((a) => `<li><span class="lib">${esc(a.libelle)}<br><span class="petit">${E(M.mensuel(a))}/mois</span></span><select data-a="utilite" data-id="${esc(a.id)}" aria-label="Utilité" style="width:auto">${[['inconnue', 'Utilité ?'], ['utile', 'Utile'], ['a_verifier', 'À vérifier'], ['inutile', 'Inutile']].map(([v, l]) => `<option value="${v}"${a.utilite === v ? ' selected' : ''}>${l}</option>`).join('')}</select></li>`).join('')}</ul></section>`;
    if (c.anomalies.length) html += `<section class="carte"><h2>À vérifier</h2><ul class="hyp">${c.anomalies.map((a) => `<li>${esc(a.message)}</li>`).join('')}</ul></section>`;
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
    if (!texte) return;
    S.chat.push({ qui: 'moi', texte });
    const r = D.repondre(S.conv, texte, { aujourdhui: auj() });
    S.conv = r.etat;
    if (r.action) {
      try { await executer(r.action); S.chat.push({ qui: 'coach', texte: r.reponse }); await recharger(); return; }
      catch (e) { S.chat.push({ qui: 'coach', texte: 'Je n’ai pas pu enregistrer : ' + e.message }); return afficher(); }
    }
    S.chat.push({ qui: 'coach', texte: r.demande ? repondreQuestion(r.demande) : r.reponse });
    afficher();
  }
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
  function repondreQuestion(q) {
    const c = calculs();
    if (q === 'reste') {
      const r = c.reste;
      return 'Il vous reste ' + E(r.reste) + ' ce mois-ci.\n' + r.hypotheses.join('\n')
        + (!S.d.flux.length ? '\nAttention : aucune opération enregistrée, ce chiffre est donc incomplet.' : !r.recu ? '\nAucune rentrée d’argent n’est enregistrée ce mois-ci : si votre salaire est arrivé, dites-le-moi (« J’ai reçu 1 450 € de salaire »).' : '');
    }
    if (q === 'prevision') {
      const p = c.prev;
      if (!p.possible) return p.raison + ' Par exemple : « Mon solde est de 850 € ».';
      return (p.risqueDecouvert ? 'Risque de découvert le ' + dateFr(p.premierSousSeuil) + '. ' : 'Pas de découvert prévu d’ici le ' + dateFr(p.au) + '. ')
        + 'Point le plus bas : ' + E(p.minimum.solde) + ' le ' + dateFr(p.minimum.jour) + '. Fiabilité : ' + p.fiabilite + '.\n' + p.hypotheses.join('\n');
    }
    if (q === 'sante') {
      const s = c.sante;
      return s.dimensions.map((x) => '• ' + x.nom + ' : ' + (x.note === null ? 'non évalué' : { solide: 'solide', fragile: 'fragile', a_renforcer: 'à renforcer' }[x.niveau]) + '. ' + x.explication).join('\n') + '\n' + s.message;
    }
    if (q === 'economies') {
      if (!c.pistes.length) return 'Je n’ai pas encore de piste. Dites-moi vos abonnements et charges régulières (« Netflix 13,49 € par mois ») pour que je les examine.';
      return c.pistes.length + ' piste(s), jusqu’à ' + E(c.pistes.reduce((s, p) => s + p.montant_mensuel, 0)) + ' par mois si tout était fait :\n' + c.pistes.map((p) => '• ' + p.libelle).join('\n') + '\nDétails dans l’onglet « Mes économies ».';
    }
    if (q === 'memoire') {
      const m = S.d.memoire;
      return m.length ? 'Voici ce que je sais :\n' + m.map((x) => '• ' + ({ 'compte.solde': 'Solde du compte', 'epargne.disponible': 'Épargne disponible' }[x.cle] || x.cle) + ' : ' + (x.valeur && Number.isFinite(x.valeur.montant) ? E(x.valeur.montant) : JSON.stringify(x.valeur))).join('\n') + '\nVous pouvez tout voir et oublier dans « Ce que je sais de vous », plus bas.'
        : 'Je n’ai rien en mémoire sur vous, à part vos opérations enregistrées.';
    }
    return '';
  }

  // ---------- Exemple fictif (isolé : marqué « exemple », effaçable d'un coup) ----------
  async function chargerExemple() {
    const j = auj(), m = (k, jour) => { const [y, mo] = j.split('-').map(Number); const d = new Date(y, mo - 1 - k, Math.min(jour, 28)); return M.iso(d); };
    const flux = [];
    for (let k = 0; k <= 3; k++) flux.push(
      { jour: m(k, 2), sens: 'entree', montant: 145000, categorie: 'salaire', libelle: 'Salaire (exemple)' },
      { jour: m(k, 5), sens: 'sortie', montant: 60000, categorie: 'logement', libelle: 'Loyer (exemple)' },
      { jour: m(k, 8), sens: 'sortie', montant: 8200 + k * 700, categorie: 'courses', libelle: 'Supermarché (exemple)' },
      { jour: m(k, 15), sens: 'sortie', montant: 6000, categorie: 'transport', libelle: 'Carburant (exemple)' },
      { jour: m(k, 20), sens: 'sortie', montant: 2500, categorie: 'loisirs', libelle: 'Cinéma (exemple)' });
    await api.ajouterPlusieurs('flux', flux.filter((f) => f.jour <= j).map((f) => ({ ...f, statut: 'reel', source: 'exemple', essai: true })));
    await api.ajouterPlusieurs('recurrents', [
      { libelle: 'Loyer (exemple)', type: 'charge', montant: 60000, jour: 5, categorie: 'logement' },
      { libelle: 'Électricité (exemple)', type: 'charge', montant: 6500, jour: 12, categorie: 'energie' },
      { libelle: 'Netflix (exemple)', type: 'abonnement', montant: 1349, jour: 18, categorie: 'abonnements' },
      { libelle: 'Disney+ (exemple)', type: 'abonnement', montant: 999, jour: 22, categorie: 'abonnements' },
      { libelle: 'Salaire (exemple)', type: 'revenu', montant: 145000, jour: 2, categorie: 'salaire' },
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
        const data = await api.exporter();
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        const l = document.createElement('a'); l.href = url; l.download = 'money-coach-' + auj() + '.json'; document.body.appendChild(l); l.click(); l.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      }
      else if (a === 'exemple') { if (confirm('Ajouter des données d’exemple fictives (marquées « exemple ») ? Elles s’effacent d’un clic.')) { await chargerExemple(); await recharger(); toast('Exemple chargé.'); } }
      else if (a === 'effacerExemple') { const r = await api.effacer(null, true); await recharger(); toast(r.lignes_effacees + ' éléments d’exemple effacés.'); }
      else if (a === 'importer') {
        const n = S.importe.nouvelles.map((o) => ({ jour: o.jour, sens: o.sens, montant: o.montant, libelle: o.libelle, categorie: o.categorie, statut: 'reel', source: 'import' }));
        await api.ajouterPlusieurs('flux', n); S.importe = null; await recharger(); toast(n.length + ' opérations importées.');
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
    if (el.dataset.a === 'csv' && el.files && el.files[0]) {
      const f = el.files[0];
      if (f.size > 2 * 1024 * 1024) { toast('Fichier trop gros (2 Mo au plus).', true); return; }
      const im = M.importerCSV(await f.text());
      if (im.ok) {
        const cle = (o) => [o.jour, o.sens, o.montant, (o.libelle || '').toLowerCase()].join('|');
        const deja = new Set(S.d.flux.map(cle));
        im.nouvelles = im.operations.filter((o) => !deja.has(cle(o))).map((o) => ({ ...o, categorie: o.sens === 'entree' ? 'autre' : (D.categorie(o.libelle) || 'autre') }));
        im.doublons = im.operations.length - im.nouvelles.length;
      }
      S.importe = im; afficher();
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
        const mois = M.moisDe(auj()) + '-01';
        const ex = S.d.budgets.find((b) => b.mois === mois && b.categorie === v.categorie);
        if (ex) await api.modifier('budgets', ex.id, { plafond: p }); else await api.ajouter('budgets', { mois, categorie: v.categorie, plafond: p });
        await recharger(); toast('Plafond enregistré pour ce mois.');
      }
      else if (f.dataset.f === 'flux') {
        const m = M.centimes(v.montant); if (!(m > 0)) throw new Error('Montant illisible.');
        if (v.jour > auj()) throw new Error('La date est dans le futur.');
        await api.ajouter('flux', { sens: v.sens, montant: m, jour: v.jour, categorie: v.categorie, libelle: String(v.libelle || '').slice(0, 120), statut: v.statut === 'estime' ? 'estime' : 'reel', source: 'manuel' });
        await recharger(); toast('Opération ajoutée.');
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
