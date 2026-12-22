// MONEY COACH — couche conversationnelle (règles, sans intelligence artificielle externe : budget 0 €).
// Principe : comprendre une phrase → PROPOSER une action → n'écrire qu'après « oui ».
// Une seule question à la fois quand il manque une information. Rien n'est deviné : un montant ou une date
// illisible donne une question, jamais une valeur inventée.
// Un adaptateur de modèle de langage pourra être branché plus tard (interface `comprendre`), désactivé ici.
(function (racine) {
  'use strict';
  const M = typeof module !== 'undefined' && module.exports ? require('./moteur.js') : racine.MCMoteur;

  const sansAccents = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ');

  // ---------- Catégories ----------
  const CATEGORIES = {
    courses: ['supermarche', 'supermarché', 'courses', 'carrefour', 'leclerc', 'auchan', 'lidl', 'aldi', 'intermarche', 'super u', 'casino', 'monoprix', 'franprix', 'epicerie', 'boulangerie', 'marche'],
    restaurant: ['restaurant', 'resto', 'mcdo', 'mcdonald', 'burger', 'kebab', 'pizza', 'sushi', 'cafe', 'bar', 'uber eats', 'deliveroo'],
    transport: ['essence', 'carburant', 'gasoil', 'diesel', 'plein', 'peage', 'parking', 'train', 'sncf', 'bus', 'metro', 'navigo', 'taxi', 'uber', 'garage', 'pneu', 'vidange'],
    logement: ['loyer', 'charges de copro', 'syndic', 'credit immobilier'],
    energie: ['electricite', 'edf', 'engie', 'gaz', 'eau', 'totalenergies'],
    telephone_internet: ['telephone', 'forfait', 'internet', 'box', 'free', 'orange', 'sfr', 'bouygues', 'sosh', 'red'],
    sante: ['pharmacie', 'medecin', 'docteur', 'dentiste', 'mutuelle', 'opticien', 'kine'],
    assurance: ['assurance', 'maif', 'macif', 'axa', 'matmut', 'allianz', 'groupama'],
    loisirs: ['cinema', 'concert', 'sport', 'salle de sport', 'jeu', 'jeux', 'livre', 'sortie', 'musee'],
    shopping: ['vetement', 'vetements', 'chaussures', 'amazon', 'zara', 'h&m', 'decathlon', 'fnac', 'darty', 'ikea'],
    abonnements: ['netflix', 'spotify', 'deezer', 'disney', 'prime', 'canal', 'icloud', 'youtube', 'abonnement'],
    enfants: ['creche', 'nounou', 'ecole', 'cantine', 'couches'],
    cadeaux: ['cadeau', 'cadeaux', 'anniversaire', 'noel'],
    banque: ['frais bancaires', 'agios', 'commission', 'cotisation carte'],
    impots: ['impot', 'impots', 'taxe', 'amende'],
    voyages: ['hotel', 'avion', 'vacances', 'airbnb', 'location'],
  };
  const NOMS = { courses: 'Courses', restaurant: 'Restaurant', transport: 'Transport', logement: 'Logement', energie: 'Énergie', telephone_internet: 'Téléphone et internet',
    sante: 'Santé', assurance: 'Assurance', loisirs: 'Loisirs', shopping: 'Shopping', abonnements: 'Abonnements', enfants: 'Enfants', cadeaux: 'Cadeaux', banque: 'Banque',
    impots: 'Impôts', voyages: 'Voyages', salaire: 'Salaire', aides: 'Aides', autre: 'Autre' };
  function categorie(texte) {
    const t = ' ' + sansAccents(texte) + ' ';
    let meilleur = null, long = 0;
    for (const [c, mots] of Object.entries(CATEGORIES)) for (const m of mots) {
      const mm = sansAccents(m);
      if (new RegExp('[^a-z]' + mm.replace(/[.*+?^${}()|[\]\\&]/g, '\\$&') + 's?[^a-z]').test(t) && mm.length > long) { meilleur = c; long = mm.length; }
    }
    return meilleur;
  }

  // ---------- Montant ----------
  // Accepte « 65 € », « 65 euros », « 65,50 », « 1 234,56 € », « 12.5 € ». Plusieurs montants → ambigu.
  function montant(texte) {
    const t = String(texte).replace(/\u00a0|\u202f/g, ' ');
    const re = /(\d{1,3}(?:[ .]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(€|euros?|eur\b)?/gi;
    const trouves = [];
    let m;
    while ((m = re.exec(t))) {
      const avant = t.slice(Math.max(0, m.index - 3), m.index), apres = t.slice(m.index + m[0].length, m.index + m[0].length + 2);
      if (/\/$/.test(avant) || /^\//.test(apres)) continue;               // fait partie d'une date 12/12
      if (/^\s*(janv|fevr|févr|mars|avr|mai|juin|juil|aout|août|sept|oct|nov|dec|déc)/i.test(t.slice(m.index + m[0].length))) continue;  // « le 3 décembre »
      if (/(le|du|au)\s*$/i.test(t.slice(Math.max(0, m.index - 4), m.index)) && !m[2]) continue;  // « le 12 » sans €
      if (/^\s*(%|ans?\b|mois\b|jours?\b|h\b|heures?\b)/i.test(t.slice(m.index + m[0].length))) continue;
      const c = M.centimes(m[1].replace(/ /g, ''));
      if (c > 0) trouves.push({ c, euro: !!m[2] });
    }
    const avecEuro = trouves.filter((x) => x.euro);
    const choix = avecEuro.length ? avecEuro : trouves;
    if (!choix.length) return { etat: 'absent' };
    if (choix.length > 1) return { etat: 'ambigu', valeurs: choix.map((x) => x.c) };
    return { etat: 'ok', valeur: choix[0].c };
  }

  // ---------- Date ----------
  const MOIS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
  const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  function dateDe(texte, aujourdhui) {
    const t = sansAccents(texte);
    if (/avant[- ]hier/.test(t)) return M.ajouterJours(aujourdhui, -2);
    if (/\bhier\b/.test(t)) return M.ajouterJours(aujourdhui, -1);
    if (/aujourd ?hui|ce matin|ce midi|ce soir|tout a l heure/.test(t)) return aujourdhui;
    let m = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
    if (m) {
      const [y0] = aujourdhui.split('-').map(Number);
      let y = m[3] ? Number(m[3].length === 2 ? '20' + m[3] : m[3]) : y0;
      const d = M.iso(new Date(y, Number(m[2]) - 1, Number(m[1])));
      if (!m[3] && d > aujourdhui) y--;
      return valide(y, Number(m[2]), Number(m[1]));
    }
    m = t.match(/\b(\d{1,2}|1er)\s+(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?:\s+(\d{4}))?/);
    if (m) {
      const j = m[1] === '1er' ? 1 : Number(m[1]), mo = MOIS.indexOf(m[2]) + 1;
      let y = m[3] ? Number(m[3]) : Number(aujourdhui.slice(0, 4));
      if (!m[3] && M.iso(new Date(y, mo - 1, j)) > aujourdhui) y--;
      return valide(y, mo, j);
    }
    m = t.match(/\b(dimanche|lundi|mardi|mercredi|jeudi|vendredi|samedi)( dernier)?\b/);
    if (m) {
      const cible = JOURS.indexOf(m[1]);
      const [y, mo, j] = aujourdhui.split('-').map(Number);
      const auj = new Date(y, mo - 1, j).getDay();
      let ecart = (auj - cible + 7) % 7; if (ecart === 0) ecart = 7;
      return M.ajouterJours(aujourdhui, -ecart);
    }
    m = t.match(/\ble (\d{1,2}|1er)\b/);
    if (m) {
      const j = m[1] === '1er' ? 1 : Number(m[1]);
      let [y, mo] = aujourdhui.split('-').map(Number);
      if (M.iso(new Date(y, mo - 1, j)) > aujourdhui) { mo--; if (mo < 1) { mo = 12; y--; } }
      return valide(y, mo, j);
    }
    return null;
    function valide(y, mo, j) { const d = new Date(y, mo - 1, j); return d.getMonth() === mo - 1 && d.getDate() === j ? M.iso(d) : 'invalide'; }
  }
  const dateLisible = (iso) => { const [y, m, j] = iso.split('-').map(Number); return j + ' ' + MOIS[m - 1].replace('fevrier', 'février').replace('aout', 'août').replace('decembre', 'décembre') + ' ' + y; };

  // ---------- Intentions ----------
  function intention(texte) {
    const t = sansAccents(texte).trim();
    if (!t) return 'vide';
    if (/^(oui|ok|d accord|c est bon|je confirme|confirme|valide|exact|parfait|yes)\b/.test(t)) return 'oui';
    if (/^(non|annule|annuler|stop|laisse tomber|pas du tout)\b/.test(t)) return 'non';
    if (/oublie|efface (ce|ma|la) (que|memoire)|supprime (ce que|ma memoire)/.test(t)) return 'oublier';
    if (/(que sais|ce que tu sais|tu sais quoi|ma memoire|montre.*memoire)/.test(t)) return 'memoire';
    if (/^(aide|help|\?|que peux|qu est ce que tu (peux|sais) faire|comment (ca marche|t utiliser))/.test(t)) return 'aide';
    if (/(mon solde|solde (du|de mon) compte|sur mon compte|j ai .{0,20}(en banque|sur le compte))/.test(t) && montant(texte).etat !== 'absent') return 'solde';
    if (/(d epargne|de cote|sur mon livret|sur le livret|en epargne)/.test(t) && /^(j ai|il y a|mon epargne|j ai deja)/.test(t) && montant(texte).etat !== 'absent') return 'epargne';
    if (/(combien|qu est ce qu)?.*(il me reste|reste a vivre|reste disponible|mon reste)/.test(t)) return 'reste';
    if (/(decouvert|fin du mois|prevision|vais je|est ce que je vais|ca passe)/.test(t)) return 'prevision';
    if (/(sante|comment je m en sors|bilan|ma situation|diagnostic)/.test(t)) return 'sante';
    if (/(economi|reduire|depenser moins|ou couper|faire des economies)/.test(t)) return 'economies';
    if (/(je dois|credit|pret|dette|emprunt|rembourse)/.test(t) && !/(j ai (paye|depense))/.test(t)) return 'dette';
    if (/(je veux|objectif|mettre de cote|economiser pour|projet)/.test(t)) return 'objectif';
    if (/(chaque mois|tous les mois|par mois|mensuel|abonne|abonnement|prelevement|par an|chaque annee|par semaine|chaque semaine)/.test(t)) return 'recurrent';
    if (/(j ai (recu|touche|gagne|ete paye)|on m a (verse|vire|paye)|virement de|remboursement de|salaire de|prime de|caf m a)/.test(t)) return 'revenu';
    if (/(j ai (depense|paye|achete|claque|mis|fait le plein|regle)|ca m a coute|depense de|achat de|pay[ée] )/.test(t) || montant(texte).etat === 'ok') return 'depense';
    return 'inconnue';
  }

  // ---------- Libellé ----------
  function libelle(texte) {
    const t = String(texte).trim();
    const m = t.match(/(?:^|\s)(?:au|a la|à la|aux|à|chez|pour|en|d['’]|de)\s+(?!\d)([^,.;!?]{2,60}?)(?=\s+(?:hier|aujourd|avant-hier|ce |le \d|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|\d)|[,.;!?]|$)/i);
    if (m) return m[1].replace(/\s+/g, ' ').replace(/^(l['’]|le |la |les )/i, '').trim().replace(/^./, (c) => c.toUpperCase()).slice(0, 120);
    return '';
  }

  // ---------- Fréquence ----------
  function frequence(texte) {
    const t = sansAccents(texte);
    if (/par semaine|chaque semaine|hebdo/.test(t)) return 'hebdomadaire';
    if (/par trimestre|chaque trimestre|trimestriel/.test(t)) return 'trimestriel';
    if (/par an\b|chaque annee|annuel|tous les ans/.test(t)) return 'annuel';
    return 'mensuel';
  }

  // ---------- Conversation ----------
  // etat : { attente: null | { action, manque, question } }.  Renvoie { reponse, proposition?, action?, etat }.
  function creer() { return { attente: null }; }

  function repondre(etat, texte, contexte) {
    const auj = (contexte && contexte.aujourdhui) || M.iso(new Date());
    const it = intention(texte);

    // 1. Une proposition attend une confirmation ou un complément.
    if (etat.attente) {
      const a = etat.attente;
      if (it === 'non') return { reponse: 'D’accord, je n’enregistre rien.', etat: creer() };
      if (a.manque) {
        const complete = completer(a.action, a.manque, texte, auj);
        if (complete.erreur) return { reponse: complete.erreur + ' ' + a.question, etat };
        return proposer(complete.action, auj);
      }
      if (it === 'oui') return { reponse: confirmationFaite(a.action), action: a.action, etat: creer() };
      // Correction directe : « non, 56 € », « c'était avant-hier », « catégorie restaurant »
      const corrige = corriger(a.action, texte, auj);
      if (corrige) return proposer(corrige, auj);
      return { reponse: 'Je n’ai pas compris. Répondez « oui » pour enregistrer, « non » pour annuler, ou corrigez (par exemple « 56 € » ou « hier »).', etat };
    }

    // 2. Nouvelle demande.
    switch (it) {
      case 'vide': return { reponse: 'Je vous écoute.', etat };
      case 'oui': case 'non': return { reponse: 'Il n’y a rien en attente. Dites-moi par exemple : « J’ai dépensé 65 € au supermarché hier ».', etat };
      case 'aide': return { reponse: AIDE, etat };
      case 'reste': case 'prevision': case 'sante': case 'economies': case 'memoire':
        return { reponse: null, demande: it, etat };
      case 'oublier': return { reponse: 'Pour effacer un élément de ma mémoire, ouvrez « Ce que je sais de vous » et touchez « Oublier » à côté de l’élément. Pour tout effacer : Réglages du coach → « Effacer mes données ».', demande: 'memoire', etat };
      case 'depense': case 'revenu': return proposer(analyserFlux(texte, it === 'revenu' ? 'entree' : 'sortie', auj), auj);
      case 'recurrent': return proposer(analyserRecurrent(texte), auj);
      case 'solde': case 'epargne': {
        const m = montant(texte);
        const cle = it === 'solde' ? 'compte.solde' : 'epargne.disponible';
        const negatif = it === 'solde' && /(-\s*\d|decouvert|dans le rouge|moins)/.test(sansAccents(texte));
        return proposer({ type: 'memoire', donnees: { cle, montant: m.etat === 'ok' ? (negatif ? -m.valeur : m.valeur) : null, date: auj } , montantAmbigu: m.etat === 'ambigu' ? m.valeurs : null }, auj);
      }
      case 'dette': return proposer(analyserDette(texte), auj);
      case 'objectif': return proposer(analyserObjectif(texte, auj), auj);
      default: return { reponse: 'Je n’ai pas compris. Exemples : « J’ai dépensé 65 € au supermarché hier », « Mon loyer est de 600 € par mois », « Combien il me reste ? ». Tapez « aide » pour tout voir.', etat };
    }
  }

  function analyserFlux(texte, sens, auj) {
    const m = montant(texte), d = dateDe(texte, auj), cat = categorie(texte);
    return { type: 'flux', donnees: { sens, montant: m.etat === 'ok' ? m.valeur : null, jour: d === null ? auj : d, dateDonnee: d !== null,
      categorie: sens === 'entree' ? (/(salaire|paie|paye)/i.test(sansAccents(texte)) ? 'salaire' : /(caf|aide|apl|prime d activite|rsa)/.test(sansAccents(texte)) ? 'aides' : 'autre') : (cat || null),
      libelle: libelle(texte), statut: 'reel', source: 'conversation' }, montantAmbigu: m.etat === 'ambigu' ? m.valeurs : null };
  }
  function analyserRecurrent(texte) {
    const t = sansAccents(texte), m = montant(texte), cat = categorie(texte);
    const type = /(salaire|je gagne|je touche|revenu|caf|allocation|pension)/.test(t) ? 'revenu' : (cat === 'abonnements' || /abonne/.test(t)) ? 'abonnement' : 'charge';
    const jm = t.match(/\ble (\d{1,2}|1er)\b/);
    return { type: 'recurrent', donnees: { type, montant: m.etat === 'ok' ? m.valeur : null, frequence: frequence(texte), jour: jm ? (jm[1] === '1er' ? 1 : Math.min(31, Number(jm[1]))) : null,
      libelle: libelle(texte) || (cat ? NOMS[cat] : ''), categorie: cat || (type === 'revenu' ? 'salaire' : 'autre'), source: 'conversation' }, montantAmbigu: m.etat === 'ambigu' ? m.valeurs : null };
  }
  function analyserDette(texte) {
    const t = String(texte);
    const taux = t.match(/(\d+(?:[.,]\d+)?)\s*%/);
    const mens = t.match(/(\d[\d .,]*)\s*(?:€|euros?)\s*(?:par mois|\/ ?mois|mensuel)/i);
    const sansMens = mens ? t.replace(mens[0], ' ') : t;
    const cap = montant(sansMens.replace(taux ? taux[0] : '', ' '));
    const jp = t.match(/(?:prélev|prelev|le)\s*(?:é|e|ée|ee)?\s*(?:le\s+)?(\d{1,2}|1er)\b(?!\s*(?:€|euros?|%|\/))/i);
    return { type: 'dette', donnees: { jour: jp ? (jp[1] === '1er' ? 1 : Number(jp[1])) : undefined, libelle: libelle(texte) || 'Crédit', capital: cap.etat === 'ok' ? cap.valeur : null,
      taux: taux ? Number(taux[1].replace(',', '.')) : null, mensualite: mens ? M.centimes(mens[1].trim()) : null, source: 'conversation' } };
  }
  function analyserObjectif(texte, auj) {
    const t = sansAccents(texte), m = montant(texte);
    let echeance = null;
    const mm = t.match(/(?:en|d ici|avant)\s+(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?:\s+(\d{4}))?/);
    if (mm) {
      const mo = MOIS.indexOf(mm[1]) + 1; let y = mm[2] ? Number(mm[2]) : Number(auj.slice(0, 4));
      if (!mm[2] && M.iso(new Date(y, mo - 1, 1)) <= auj) y++;
      echeance = M.iso(new Date(y, mo, 0));
    }
    const type = /(precaution|imprevu|coup dur|urgence)/.test(t) ? 'precaution' : 'projet';
    const lib = (String(texte).match(/pour\s+([^,.;!?]{2,60}?)(?=\s+(?:en|d'ici|d’ici|avant)\b|[,.;!?]|$)/i) || [])[1];
    return { type: 'objectif', donnees: { libelle: lib ? lib.trim().replace(/^./, (c) => c.toUpperCase()) : (type === 'precaution' ? 'Épargne de précaution' : ''), type,
      cible: m.etat === 'ok' ? m.valeur : null, echeance, source: 'conversation' } };
  }

  // Ce qui manque, dans l'ordre : une seule question à la fois.
  function manque(action, auj) {
    const d = action.donnees;
    if (action.montantAmbigu) return { champ: 'montant', question: 'J’ai vu plusieurs montants (' + action.montantAmbigu.map(M.euros).join(', ') + '). Lequel est le bon ?' };
    if (action.type === 'flux') {
      if (!d.montant) return { champ: 'montant', question: 'Quel montant ?' };
      if (d.jour === 'invalide') return { champ: 'jour', question: 'Cette date n’existe pas. Quel jour ?' };
      if (d.jour > auj) return { champ: 'jour', question: 'Cette date est dans le futur. Quel jour exactement ?' };
      if (d.sens === 'sortie' && !d.categorie) return { champ: 'categorie', question: 'C’était pour quoi ? (courses, transport, restaurant, loisirs, santé…)' };
    }
    if (action.type === 'recurrent') {
      if (!d.montant) return { champ: 'montant', question: 'Quel montant ?' };
      if (!d.libelle) return { champ: 'libelle', question: 'Comment l’appeler ? (par exemple « Loyer » ou « Netflix »)' };
    }
    if (action.type === 'dette') {
      if (!d.capital) return { champ: 'capital', question: 'Combien reste-t-il à rembourser ?' };
      if (!d.mensualite) return { champ: 'mensualite', question: 'Combien remboursez-vous chaque mois ?' };
      if (d.jour === undefined) return { champ: 'jourDette', question: 'Quel jour du mois la mensualité est-elle prélevée ? (par exemple « le 10 », ou « je ne sais pas »)' };
      if (d.taux === null) return { champ: 'taux', question: 'Quel est le taux (TAEG) ? Il figure sur le contrat ou le relevé. Répondez « je ne sais pas » si besoin.' };
    }
    if (action.type === 'memoire' && d.montant === null) return { champ: 'montant', question: 'Quel montant ?' };
    if (action.type === 'objectif') {
      if (!d.cible) return { champ: 'cible', question: 'Quel montant voulez-vous atteindre ?' };
      if (!d.libelle) return { champ: 'libelle', question: 'C’est pour quel projet ?' };
    }
    return null;
  }

  function completer(action, m, texte, auj) {
    const a = JSON.parse(JSON.stringify(action));
    const d = a.donnees;
    if (['montant', 'capital', 'mensualite', 'cible'].includes(m.champ)) {
      const v = montant(texte);
      if (v.etat !== 'ok') return { erreur: v.etat === 'ambigu' ? 'Un seul montant, s’il vous plaît.' : 'Je n’ai pas reconnu de montant.' };
      d[m.champ] = v.valeur; delete a.montantAmbigu;
    } else if (m.champ === 'jour') {
      const j = dateDe(texte, auj);
      if (!j || j === 'invalide' || j > auj) return { erreur: 'Je n’ai pas reconnu une date passée valable.' };
      d.jour = j; d.dateDonnee = true;
    } else if (m.champ === 'categorie') {
      d.categorie = categorie(texte) || categorieDirecte(texte) || 'autre';
      if (!d.libelle) d.libelle = String(texte).trim().slice(0, 120).replace(/^./, (c) => c.toUpperCase());
    } else if (m.champ === 'jourDette') {
      if (/ne sais pas|sais pas|aucune idee|inconnu/.test(sansAccents(texte))) d.jour = null;
      else { const x = String(texte).match(/(\d{1,2}|1er)/); const j = x ? (x[1] === '1er' ? 1 : Number(x[1])) : NaN; if (!(j >= 1 && j <= 31)) return { erreur: 'Je n’ai pas reconnu un jour entre 1 et 31.' }; d.jour = j; }
    } else if (m.champ === 'taux') {
      if (/ne sais pas|sais pas|aucune idee|inconnu/.test(sansAccents(texte))) d.taux = 'inconnu';
      else { const x = String(texte).match(/(\d+(?:[.,]\d+)?)/); if (!x) return { erreur: 'Je n’ai pas reconnu de taux.' }; d.taux = Number(x[1].replace(',', '.')); if (!(d.taux >= 0 && d.taux < 100)) return { erreur: 'Ce taux paraît impossible.' }; }
    } else if (m.champ === 'libelle') {
      const l = String(texte).trim(); if (l.length < 2) return { erreur: 'Un nom un peu plus long, s’il vous plaît.' };
      d.libelle = l.slice(0, 120).replace(/^./, (c) => c.toUpperCase());
    }
    return { action: a };
  }
  function categorieDirecte(texte) {
    const t = sansAccents(texte).trim();
    for (const [c, n] of Object.entries(NOMS)) if (sansAccents(n) === t || c === t) return c;
    return null;
  }
  function corriger(action, texte, auj) {
    const a = JSON.parse(JSON.stringify(action));
    const d = a.donnees; let change = false;
    const v = montant(texte);
    if (v.etat === 'ok' && a.type === 'memoire') { d.montant = v.valeur; return a; }
    if (v.etat === 'ok') { if (a.type === 'dette') d.capital = v.valeur; else if (a.type === 'objectif') d.cible = v.valeur; else d.montant = v.valeur; change = true; }
    const j = dateDe(texte, auj);
    if (j && a.type === 'flux') { d.jour = j; d.dateDonnee = true; change = true; }
    const c = categorie(texte) || categorieDirecte(texte.replace(/^.*cat[ée]gorie\s*/i, ''));
    if (c && (a.type === 'flux' || a.type === 'recurrent')) { d.categorie = c; change = true; }
    return change ? a : null;
  }

  function proposer(action, auj) {
    const m = manque(action, auj);
    if (m) return { reponse: m.question, etat: { attente: { action, manque: m, question: m.question } } };
    if (action.type === 'dette' && action.donnees.taux === 'inconnu') action.donnees.taux = null;
    return { reponse: resume(action) + ' Je l’enregistre ?', proposition: action, etat: { attente: { action } } };
  }

  function resume(a) {
    const d = a.donnees;
    if (a.type === 'flux') {
      const quand = d.dateDonnee ? 'le ' + dateLisible(d.jour) : 'aujourd’hui (' + dateLisible(d.jour) + ')';
      return d.sens === 'sortie'
        ? 'Dépense de ' + M.euros(d.montant) + ', ' + (NOMS[d.categorie] || d.categorie).toLowerCase() + (d.libelle ? ' (' + d.libelle + ')' : '') + ', ' + quand + '.'
        : 'Rentrée d’argent de ' + M.euros(d.montant) + (d.libelle ? ' (' + d.libelle + ')' : '') + ', ' + quand + ', comptée comme reçue.';
    }
    if (a.type === 'recurrent') {
      const f = { hebdomadaire: 'par semaine', mensuel: 'par mois', trimestriel: 'par trimestre', annuel: 'par an' }[d.frequence];
      const quoi = { revenu: 'Revenu régulier', charge: 'Dépense régulière', abonnement: 'Abonnement' }[d.type];
      return quoi + ' « ' + d.libelle + ' » : ' + M.euros(d.montant) + ' ' + f + (d.jour ? ', le ' + d.jour + ' du mois' : '') + (d.frequence !== 'mensuel' ? ' (soit ' + M.euros(M.mensuel(d)) + ' par mois)' : '') + '.';
    }
    if (a.type === 'dette') return 'Crédit « ' + d.libelle + ' » : reste ' + M.euros(d.capital) + ', ' + M.euros(d.mensualite) + ' par mois' + (d.jour ? ' (prélevée le ' + d.jour + ')' : ', date de prélèvement inconnue') + ', taux ' + (d.taux === null ? 'inconnu (les intérêts ne pourront pas être calculés)' : String(d.taux).replace('.', ',') + ' %') + '.';
    if (a.type === 'memoire') return (d.cle === 'compte.solde' ? 'Solde de votre compte : ' : 'Épargne disponible : ') + M.euros(d.montant) + ', au ' + dateLisible(d.date) + '.';
    if (a.type === 'objectif') return 'Objectif « ' + d.libelle + ' » : ' + M.euros(d.cible) + (d.echeance ? ' d’ici le ' + dateLisible(d.echeance) : ', sans date') + '.';
    return '';
  }
  function confirmationFaite(a) {
    return { flux: 'C’est noté.', recurrent: 'C’est noté. Je le compterai dans vos prévisions.', dette: 'C’est noté. Je peux maintenant comparer les façons de rembourser.', objectif: 'C’est noté. Je suivrai votre progression.', memoire: 'C’est noté. Mettez-le à jour quand il change : mes prévisions en dépendent.' }[a.type];
  }

  const AIDE = 'Je peux :\n• noter une dépense : « J’ai dépensé 65 € au supermarché hier »\n• noter une rentrée : « J’ai reçu 1 500 € de salaire »\n• noter une dépense régulière : « Mon loyer est de 600 € par mois, le 5 »\n• noter un crédit : « Je dois 3 000 € à Cofidis, 120 € par mois, 19,9 % »\n• suivre un projet : « Je veux mettre 1 000 € de côté pour les vacances en juillet »\n• répondre : « Combien il me reste ? », « Est-ce que je vais être à découvert ? », « Où faire des économies ? », « Comment je m’en sors ? »\nJe vous demande toujours confirmation avant d’enregistrer.';

  // Emplacement prévu pour un modèle de langage (désactivé : budget 0 €, et aucune donnée ne quitte l'appareil vers un tiers).
  const adaptateurModele = { actif: false, comprendre: null };

  const API = { creer, repondre, intention, montant, dateDe, categorie, libelle, frequence, resume, NOMS, CATEGORIES, adaptateurModele, sansAccents };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else racine.MCDialogue = API;
})(typeof self !== 'undefined' ? self : this);
