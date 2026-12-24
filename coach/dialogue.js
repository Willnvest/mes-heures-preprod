// MONEY COACH — couche conversationnelle (règles, sans intelligence artificielle externe : budget 0 €).
// Principe : comprendre une phrase → PROPOSER une action → n'écrire qu'après « oui ».
// Une seule question à la fois quand il manque une information. Rien n'est deviné : un montant ou une date
// illisible donne une question, jamais une valeur inventée.
// Un adaptateur de modèle de langage pourra être branché plus tard (interface `comprendre`), désactivé ici.
(function (racine) {
  'use strict';
  const enNode = typeof module !== 'undefined' && module.exports;
  const M = enNode ? require('./moteur.js') : racine.MCMoteur;
  const K = enNode ? require('./categories.js') : racine.MCCategories;
  const C = enNode ? require('./connaissances.js') : racine.MCConnaissances;

  const sansAccents = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ');

  // ---------- Fautes de frappe ----------
  // Un mot proche (une lettre de différence, deux pour les mots longs) d'un mot connu est corrigé.
  const VOCABULAIRE = ['economie', 'economies', 'economiser', 'depense', 'depenses', 'depenser', 'depensee', 'abonnement', 'abonnements', 'combien', 'epargne', 'epargner',
    'decouvert', 'salaire', 'credit', 'credits', 'courses', 'budget', 'prevision', 'situation', 'conseil', 'conseils', 'dettes', 'rembourser', 'assurance', 'electricite',
    'essence', 'restaurant', 'supermarche', 'argent', 'mensuel', 'facture', 'factures', 'loyer', 'impots', 'banque', 'releve', 'importer', 'savoir', 'besoin', 'comment',
    'pourquoi', 'aider', 'aide', 'plafond', 'objectif', 'projet', 'vacances', 'mutuelle', 'internet', 'telephone', 'forfait', 'carburant', 'charges', 'revenus', 'aides', 'explique',
    'difference', 'reduire', 'diminuer', 'baisser', 'rembourse', 'mensualite', 'interets', 'resilier', 'resiliation', 'anniversaire', 'pharmacie', 'boulangerie'];
  function distance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prec = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i]; let mini = i;
      for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prec[j] + 1, cur[j - 1] + 1, prec[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); mini = Math.min(mini, cur[j]); }
      if (mini > max) return max + 1;
      prec = cur;
    }
    return prec[b.length];
  }
  function corrige(t) {
    return t.split(/(\s+)/).map((w) => {
      if (w.length < 5 || /\d/.test(w) || VOCABULAIRE.includes(w)) return w;
      const max = w.length >= 8 ? 2 : 1;
      let best = null, bd = max + 1;
      for (const v of VOCABULAIRE) { const d = distance(w, v, max); if (d < bd) { bd = d; best = v; } }
      return best && bd <= max ? best : w;
    }).join('');
  }

  // ---------- Catégories ----------
  // Renvoie « parent » ou « parent.sous » (voir categories.js). sens : 'sortie' (par défaut) ou 'entree'.
  const categorie = (texte, sens) => K.reconnaitre(texte, sens || 'sortie') || K.reconnaitre(corrige(sansAccents(texte)), sens || 'sortie');
  const NOMS = {};
  for (const e of K.liste()) if (!e.niveau) NOMS[e.cle] = e.nom;
  const nomCat = (c) => K.nom(c);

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
  const QUESTION = /\?|^(combien|comment|pourquoi|quel|quelle|quels|quelles|est ce|ou |que |qu est|quoi|dois je|puis je|peux tu|pourrais tu|explique|c est quoi|sais tu|tu peux)/;
  // Début de phrase interrogatif : jamais une saisie, même avec un montant (« D'où sort ce 1 880 € ? »).
  const INTERROGATIF = /^(combien|comment|pourquoi|quel|quelle|quels|quelles|est ce|est il|ou |d ou|que |qu est|quoi|dois je|puis je|peux tu|pourrais tu|explique|c est quoi|sais tu|tu peux|tu as dit|tu dis|tu sais|as tu|ai je|vais je|suis je|serai je|a quoi|quand|qui )/;
  // Texte prêt pour les règles : minuscules sans accents, tirets et guillemets en espaces, fautes corrigées.
  const normaliser = (texte) => corrige(sansAccents(texte).replace(/[-–—«»"()]/g, ' ').trim().replace(/\s+/g, ' '));
  // Personne en détresse : passe avant tout le reste, sans IA ni réseau. « En finir avec mes dettes » n'est pas concerné.
  const DETRESSE = /suicid|\bme (tuer|pendre|foutre en l air)\b|\bme faire du mal\b|fin a (mes jours|ma vie)|(envie|veux|voudrais|prefere|prefererais) (de )?(mourir|crever|disparaitre)|(plus|pas) (envie de|la force de|le courage de) (vivre|continuer a vivre)|\ben finir\b(?! avec (?!la vie|tout|moi))/;
  const SECOURS = 'Ce que vous vivez a l’air très dur, et votre vie compte bien plus que l’argent.\n\nAppelez maintenant le 3114 : c’est gratuit, ouvert jour et nuit, et des professionnels vous écoutent sans juger. Si vous êtes en danger immédiat, appelez le 15 ou le 112. Si vous le pouvez, ne restez pas seul(e) : prévenez un proche.\n\nLes problèmes d’argent ont des solutions, même quand on n’en voit plus. On les regardera ensemble quand vous serez en sécurité.';
  function intention(texte) {
    const t = normaliser(texte);
    if (!t) return 'vide';
    if (DETRESSE.test(t)) return 'detresse';
    // Une phrase avec un montant qui n'est pas une question sert à noter quelque chose : pas de question ici.
    const aMontant = montant(texte).etat === 'ok';
    const q = aMontant && !QUESTION.test(t) ? null : question(t);
    if (q && q.type !== 'faq') return q.type;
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
    if (/^(bonjour|salut|hello|coucou|bonsoir|hey|yo)\b/.test(t)) return 'salutation';
    if (/^(merci|super|genial|top|cool|parfait|bravo)\b/.test(t)) return 'merci';
    if (q) return 'faq';  // définition demandée (après les questions sur vos chiffres, avant la saisie)
    if (INTERROGATIF.test(t) || (/\?\s*$/.test(t) && !/^(j ai|je |mon |ma |mes |hier|aujourd)/.test(t))) return 'question_libre';
    if (/(je dois|credit|pret|dette|emprunt|rembourse)/.test(t) && !/(j ai (paye|depense))/.test(t)) return 'dette';
    if (/(je veux|objectif|mettre de cote|economiser pour|projet)/.test(t)) return 'objectif';
    if (/(chaque mois|tous les mois|par mois|mensuel|abonne|abonnement|prelevement|par an|chaque annee|par semaine|chaque semaine)/.test(t)) return 'recurrent';
    if (/(j ai (recu|touche|gagne|ete paye)|on m a (verse|vire|paye)|virement de|remboursement de|salaire de|prime de|caf m a)/.test(t)) return 'revenu';
    if (/(j ai (depense|paye|achete|claque|mis|fait le plein|regle)|ca m a coute|depense de|achat de|pay[ée] )/.test(t) || montant(texte).etat === 'ok') return 'depense';
    return 'inconnue';
  }

  // ---------- Questions (aucune écriture : on répond) ----------
  // Renvoie { type, ... } ou null. Les questions qui demandent des chiffres sont transmises à l'interface
  // (qui calcule avec le moteur) ; les autres ont une réponse écrite dans connaissances.js.
  function periodeDe(t) {
    if (/mois dernier|mois precedent/.test(t)) return 'mois_dernier';
    if (/cette annee|depuis janvier|sur l annee|cette annee ci/.test(t)) return 'annee';
    if (/par mois|en moyenne|chaque mois|mensuellement/.test(t)) return 'moyenne';
    return 'mois';
  }
  function question(t) {
    // D'où viennent les chiffres (« d'où sort ce 1 880 € ? », « comment tu connais mon revenu ? »)
    if (/(d ou (sort|sortent|vient|viennent|tu (sors|tiens|sais))|comment (tu (connais|sais|as su|calcules?|trouves?)|connais tu|sais tu|as tu (su|trouve|calcule))|pourquoi tu (dis|as dit)|tu as dit|tu dis que|c est quoi ce (chiffre|montant)|ou as tu (vu|trouve|pris)|sur quoi tu te bases|ca vient d ou|tu te bases sur)/.test(t)) return { type: 'source' };
    // MES HEURES : salaire estimé, heures, planning
    if (/(planning|prochain(e)?s? (poste|mission|journee|service|jour de travail)|quand (je|est ce que je) travaille|mes prochains? jours|je bosse quand|mes horaires)/.test(t)) return { type: 'planning' };
    const mt = t.match(/(\d[\d\s]*(?:[.,]\d{1,2})?)\s*(€|euros?)/);
    if (/combien d heures/.test(t) && /(gagner|toucher|avoir|payer|pour|atteindre)/.test(t) && mt) return { type: 'heures_pour', montant: Math.round(parseFloat(mt[1].replace(/\s/g, '').replace(',', '.')) * 100) };
    if (/(mon salaire|ma paie|ma paye|mon net|mon brut|ma fiche de paie|combien (je vais|vais je|je devrais|devrais je|je vais etre) (toucher|gagner|etre paye|recevoir)|combien (je|j) (gagne|touche|ai gagne|ai touche)|combien d heures|mes heures|heures (travaillees|ce mois|faites|pointees)|j ai (fait|travaille) combien|prochaine paie|prochain salaire|salaire (de ce mois|du mois|estime|prevu)|mes (revenus|gains) (de|ce) mois)/.test(t)) return { type: 'salaire', periode: /mois dernier|mois precedent/.test(t) ? 'mois_dernier' : /mois prochain/.test(t) ? 'mois_prochain' : 'mois' };
    // Achat envisagé : « est-ce que je peux m'acheter un téléphone à 300 € ? »
    if (/(je peux (me permettre|m acheter|acheter|depenser|me payer|prendre)|puis je (me permettre|m acheter|acheter|depenser|me payer)|est ce que je peux (me permettre|m acheter|acheter|depenser|me payer|prendre)|ai je les moyens|j ai les moyens|c est raisonnable|ca passe (si|pour))/.test(t) && mt) return { type: 'permettre', montant: Math.round(parseFloat(mt[1].replace(/\s/g, '').replace(',', '.')) * 100) };
    // Objectif dans le temps : « en combien de temps je peux mettre 1 000 € de côté ? »
    if (/(en combien de temps|combien de temps|quand (pourrai je|est ce que je pourrai|vais je pouvoir))/.test(t) && mt) return { type: 'delai', montant: Math.round(parseFloat(mt[1].replace(/\s/g, '').replace(',', '.')) * 100) };
    // Transferts entre ses propres comptes (« combien me coûtent mes transferts ? », « combien j'ai envoyé vers Revolut ? »)
    if (/(transferts?|entre mes comptes|vers mon autre compte|(vers|sur|depuis|de) (revolut|n26|wise))/.test(t) && /(combien|coute|frais|total|quel|liste|mes transferts)/.test(t)) return { type: 'transferts', periode: periodeDe(t) };
    // Comparaison avec le mois précédent
    if (/(plus|moins) (que|qu) (le mois (dernier|precedent)|avant)|par rapport au mois (dernier|precedent)|compar(e|er|aison) .*mois|evolution|ca augmente|j ai depense plus/.test(t)) return { type: 'comparaison' };
    if (/(frais bancaires|frais de (banque|retrait|tenue)|agios|commissions?) .*(combien|paye|payes|coute)|combien .*(frais bancaires|frais de banque|frais de retrait)/.test(t)) return { type: 'depenses', categorie: 'banque', periode: periodeDe(t) };
    if (/(par jour|chaque jour|quotidien)/.test(t) && /(depense|budget|combien)/.test(t)) return { type: 'par_jour' };
    if (/(resume|recapitulatif|recap|point complet|fais (le|un) point|vue d ensemble|ou j en suis|comment ca va (financierement|niveau argent)|tableau de bord)/.test(t)) return { type: 'point' };
    if (/(qui es tu|tu es qui|t es qui|es tu (une|un) (ia|intelligence|robot|humain)|tu es (une|un) (ia|robot))/.test(t)) return { type: 'quiestu' };
    if (/(que doi[st]? tu savoir|savoir (de|sur) moi|ce que tu dois savoir|qu est ce que tu dois savoir|de quoi (as|aurais) tu besoin|qu est ce qu il te faut|que te faut il|que dois je te dire|quelles? (infos|informations)|que veux tu savoir|qu as tu besoin|tu as besoin de quoi|il te manque quoi|qu est ce qui te manque)/.test(t)) return { type: 'besoin_infos' };
    if (/(comment|ou) .*(importer|ajouter|envoyer|charger|scanner|photographier).*(releve|fichier|pdf|photo|document|banque)|importer (un|mon) releve/.test(t)) return { type: 'tuto', sujet: 'import' };
    if (/(comment|a quoi) .*(marche|fonctionne|sert|utiliser).*(mes economies|onglet economies|economies)|explique.*(mes economies|onglet)/.test(t)) return { type: 'tuto', sujet: 'economies' };
    if (/(comment|ou) .*(plafond|budget par categorie|limiter mes depenses)/.test(t)) return { type: 'tuto', sujet: 'plafond' };
    if (/(ou part|ou passe|ou va) (mon|l|tout mon) argent|plus gros(ses)? (depenses|postes)|depense le plus|mes (gros|principaux) postes|repartition de mes depenses|sur quoi je depense/.test(t)) return { type: 'top', periode: periodeDe(t) };
    if (/(mes abonnements|combien .*abonnements|quels? .*abonnements|liste .*abonnements)/.test(t) && !/(netflix|spotify|deezer|disney)/.test(t) && !/\d/.test(t)) return { type: 'abonnements' };
    if (/(combien (je gagne|je touche|j ai de revenus|me rapporte)|mes revenus|quels? sont mes revenus)/.test(t) && !/\d/.test(t)) return { type: 'revenus' };
    if (/(combien (je dois|j ai de (dettes|credits))|mes (dettes|credits)|total de mes (dettes|credits)|quand (aurai je|vais je) fini de rembourser)/.test(t) && !/\d+\s*(€|euro)/.test(t)) return { type: 'dettes' };
    if (/(combien (je peux|puis je|pourrais je) (epargner|mettre de cote|economiser)|capacite d epargne)/.test(t)) return { type: 'capacite' };
    // « combien j'ai dépensé en courses le mois dernier », « combien je dépense en essence par mois »
    const dc = t.match(/(combien|total|montant)\b.*\b(depense|depenses|depensee|claque|mis|paye|coute|coutent|coute|sorti)\b(.*)$/);
    if (dc) {
      const reste = dc[3] || '';
      const cat = K.reconnaitre(reste, 'sortie') || K.parNom(reste.replace(/^.*\b(en|pour|au|aux|a la|chez|de|d|dans)\s+/, '').replace(/\b(ce mois.*|le mois.*|cette annee.*|par mois.*|en moyenne.*)$/, ''), 'sortie');
      return { type: 'depenses', categorie: cat, periode: periodeDe(t) };
    }
    // Conseils pour dépenser moins sur un poste
    if (/(comment|astuce|astuces|conseil|conseils|idee|idees|aide moi|que faire|peux tu m aider).*(economis|reduire|diminuer|depenser moins|payer moins|baisser|faire baisser|moins cher)/.test(t) || /(economis|reduire|diminuer|baisser|payer moins).*(sur|en|pour|de|d|mes|mon|ma)\s/.test(t)) {
      const cat = K.reconnaitre(t, 'sortie');
      if (cat) return { type: 'conseil', categorie: K.parent(cat) };
    }
    if (/(economi|depenser moins|mettre de cote|ou couper)/.test(t) && !/(epargne de precaution|livret)/.test(t)) return { type: 'economies' };
    // Définitions et explications
    if (QUESTION.test(t) || /^(explique|definition|definis|parle moi)/.test(t)) {
      const f = C.chercher(t);
      if (f && f.score >= 2) return { type: 'faq', cle: f.cle };
    }
    return null;
  }

  // ---------- Libellé ----------
  function libelle(texte) {
    const t = String(texte).trim();
    const m = t.match(/(?:^|\s)(?:au|a la|à la|aux|à|chez|pour|en|d['’]|de)\s+(?!\d)([^,.;!?]{2,60}?)(?=\s+(?:hier|aujourd|avant-hier|ce |le \d|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|par (?:mois|semaine|an|trimestre)|chaque|tous les|\d)|[,.;!?]|$)/i);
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
  function creer() { return { attente: null, sujet: null }; }

  function repondre(etat, texte, contexte) {
    const auj = (contexte && contexte.aujourdhui) || M.iso(new Date());
    const it = intention(texte);
    if (it === 'detresse') return { reponse: SECOURS, etat: creer() };

    // 1. Une proposition attend une confirmation ou un complément.
    if (etat.attente) {
      const a = etat.attente;
      if (it === 'non') return { reponse: 'D’accord, je n’enregistre rien.', etat: creer() };
      const nt = normaliser(texte);
      if (it !== 'oui' && (INTERROGATIF.test(nt) || /\?\s*$/.test(nt))) {
        const r = repondre(creer(), texte, contexte);
        return { ...r, reponse: r.reponse === null ? null : 'Je laisse de côté l’enregistrement en cours.\n' + r.reponse, prefixe: 'Je laisse de côté l’enregistrement en cours.' };
      }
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
      case 'reste': case 'prevision': case 'sante': case 'memoire':
        return { reponse: null, demande: it, etat: { attente: null, sujet: it } };
      case 'economies': return { reponse: null, demande: 'economies', etat: { attente: null, sujet: 'economies' } };
      case 'salutation': return { reponse: 'Bonjour ! Dites-moi une dépense, une rentrée d’argent, ou posez une question (« Où part mon argent ? », « Comment payer moins d’électricité ? »).', etat };
      case 'merci': return { reponse: 'Avec plaisir. Je reste là si vous avez une autre question.', etat };
      case 'quiestu': return { reponse: C.QUI, etat };
      case 'besoin_infos': return { reponse: null, demande: { type: 'besoin_infos', sujet: etat.sujet || null }, etat };
      case 'tuto': { const q = question(normaliser(texte)); return { reponse: C.TUTO[q.sujet], etat: { attente: null, sujet: q.sujet === 'economies' ? 'economies' : etat.sujet } }; }
      case 'faq': { const q = question(normaliser(texte)); return { reponse: C.FAQ[q.cle].texte, etat: { attente: null, sujet: 'faq' } }; }
      case 'conseil': { const q = question(normaliser(texte)); return { reponse: null, demande: { type: 'conseil', categorie: q.categorie }, etat: { attente: null, sujet: 'economies' } }; }
      case 'top': case 'abonnements': case 'revenus': case 'dettes': case 'capacite': case 'depenses':
      case 'source': case 'planning': case 'salaire': case 'heures_pour': case 'permettre': case 'delai': case 'comparaison': case 'par_jour': case 'point': case 'transferts': {
        const q = question(normaliser(texte));
        return { reponse: null, demande: q, etat: { attente: null, sujet: q.type } };
      }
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
      case 'question_libre': {
        const f = C.chercher(normaliser(texte));
        if (f && f.score >= 1) return { reponse: 'Si votre question porte sur « ' + C.FAQ[f.cle].titre + ' » :\n' + C.FAQ[f.cle].texte, etat: { attente: null, sujet: f.cle } };
        // Pas de règle exacte : on répond avec ce qui touche au sujet, sans jamais rien enregistrer.
        return { reponse: null, demande: { type: 'libre', texte: normaliser(texte), sujet: etat.sujet || null }, etat };
      }
      default: {
        // Dernière chance : un sujet proche dans les explications.
        const f = C.chercher(corrige(sansAccents(texte)));
        if (f && f.score >= 1) return { reponse: 'Si votre question porte sur « ' + C.FAQ[f.cle].titre + ' » :\n' + C.FAQ[f.cle].texte, etat: { attente: null, sujet: f.cle } };
        return { reponse: 'Je n’ai pas compris cette phrase. Je fonctionne avec des règles, pas avec une intelligence artificielle : je comprends les dépenses, les rentrées, les questions sur votre budget et les explications courantes. Exemples :\n• « J’ai dépensé 12 € à la boulangerie »\n• « Combien j’ai dépensé en courses ce mois-ci ? »\n• « Où part mon argent ? »\n• « Comment payer moins d’électricité ? »\n• « C’est quoi le TAEG ? »\nTapez « aide » pour tout voir.', etat };
      }
    }
  }

  function analyserFlux(texte, sens, auj) {
    const m = montant(texte), d = dateDe(texte, auj);
    // « J'ai viré 50 € de Revolut vers Nickel » : l'argent revient sur le compte suivi.
    if (K.estTransfert(categorie(texte, 'sortie')) && /\b(de|depuis) (mon compte )?(revolut|n26|wise)\b/.test(sansAccents(texte))) sens = 'entree';
    const cat = categorie(texte);
    return { type: 'flux', donnees: { sens, montant: m.etat === 'ok' ? m.valeur : null, jour: d === null ? auj : d, dateDonnee: d !== null,
      categorie: sens === 'entree' ? (categorie(texte, 'entree') || 'autres_revenus') : (cat || null),
      libelle: libelle(texte), statut: 'reel', source: 'conversation' }, montantAmbigu: m.etat === 'ambigu' ? m.valeurs : null };
  }
  function analyserRecurrent(texte) {
    const t = sansAccents(texte), m = montant(texte);
    const estRevenu = /(salaire|je gagne|je touche|revenu|caf|allocation|pension|retraite|chomage|rsa|prime d activite|je percois)/.test(t);
    const cat = categorie(texte, estRevenu ? 'entree' : 'sortie');
    const type = estRevenu ? 'revenu' : ((cat && K.parent(cat) === 'abonnements') || /abonne/.test(t)) ? 'abonnement' : 'charge';
    const jm = t.match(/\ble (\d{1,2}|1er)\b/);
    return { type: 'recurrent', donnees: { type, montant: m.etat === 'ok' ? m.valeur : null, frequence: frequence(texte), jour: jm ? (jm[1] === '1er' ? 1 : Math.min(31, Number(jm[1]))) : null,
      libelle: libelle(texte) || (cat ? K.nom(cat, true) : ''), categorie: cat || (type === 'revenu' ? 'salaire' : 'autre'), source: 'conversation' }, montantAmbigu: m.etat === 'ambigu' ? m.valeurs : null };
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
      if (d.sens === 'sortie' && !d.categorie) return { champ: 'categorie', question: 'C’était pour quoi ? (courses, boulangerie, essence, restaurant, pharmacie, loisirs…)' };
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
      d.categorie = categorie(texte, d.sens) || K.parNom(texte, d.sens) || 'autre';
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
  function corriger(action, texte, auj) {
    const a = JSON.parse(JSON.stringify(action));
    const d = a.donnees; let change = false;
    const v = montant(texte);
    if (v.etat === 'ok' && a.type === 'memoire') { d.montant = v.valeur; return a; }
    if (v.etat === 'ok') { if (a.type === 'dette') d.capital = v.valeur; else if (a.type === 'objectif') d.cible = v.valeur; else d.montant = v.valeur; change = true; }
    const j = dateDe(texte, auj);
    if (j && a.type === 'flux') { d.jour = j; d.dateDonnee = true; change = true; }
    const sensA = a.type === 'flux' ? d.sens : (d.type === 'revenu' ? 'entree' : 'sortie');
    const c = categorie(texte, sensA) || K.parNom(texte.replace(/^.*cat[ée]gorie\s*/i, ''), sensA);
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
      if (K.estTransfert(d.categorie)) return 'Transfert entre vos comptes de ' + M.euros(d.montant) + ', « ' + K.nom(d.categorie, true) + ' », ' + quand + '. Ce n’est ni une dépense ni un revenu : je ne le compte pas dans votre budget. S’il y a eu des frais, notez-les à part (« 1 € de frais de transfert »).';
      return d.sens === 'sortie'
        ? 'Dépense de ' + M.euros(d.montant) + ', catégorie « ' + nomCat(d.categorie) + ' »' + (d.libelle ? ' (' + d.libelle + ')' : '') + ', ' + quand + '.'
        : 'Rentrée d’argent de ' + M.euros(d.montant) + ', « ' + nomCat(d.categorie) + ' »' + (d.libelle ? ' (' + d.libelle + ')' : '') + ', ' + quand + ', comptée comme reçue.';
    }
    if (a.type === 'recurrent') {
      const f = { hebdomadaire: 'par semaine', mensuel: 'par mois', trimestriel: 'par trimestre', annuel: 'par an' }[d.frequence];
      const quoi = { revenu: 'Revenu régulier', charge: 'Dépense régulière', abonnement: 'Abonnement' }[d.type];
      return quoi + ' « ' + d.libelle + ' » (' + nomCat(d.categorie) + ') : ' + M.euros(d.montant) + ' ' + f + (d.jour ? ', le ' + d.jour + ' du mois' : '') + (d.frequence !== 'mensuel' ? ' (soit ' + M.euros(M.mensuel(d)) + ' par mois)' : '') + '.';
    }
    if (a.type === 'dette') return 'Crédit « ' + d.libelle + ' » : reste ' + M.euros(d.capital) + ', ' + M.euros(d.mensualite) + ' par mois' + (d.jour ? ' (prélevée le ' + d.jour + ')' : ', date de prélèvement inconnue') + ', taux ' + (d.taux === null ? 'inconnu (les intérêts ne pourront pas être calculés)' : String(d.taux).replace('.', ',') + ' %') + '.';
    if (a.type === 'memoire') return (d.cle === 'compte.solde' ? 'Solde de votre compte : ' : 'Épargne disponible : ') + M.euros(d.montant) + ', au ' + dateLisible(d.date) + '.';
    if (a.type === 'objectif') return 'Objectif « ' + d.libelle + ' » : ' + M.euros(d.cible) + (d.echeance ? ' d’ici le ' + dateLisible(d.echeance) : ', sans date') + '.';
    return '';
  }
  function confirmationFaite(a) {
    return { flux: 'C’est noté.', recurrent: 'C’est noté. Je le compterai dans vos prévisions.', dette: 'C’est noté. Je peux maintenant comparer les façons de rembourser.', objectif: 'C’est noté. Je suivrai votre progression.', memoire: 'C’est noté. Mettez-le à jour quand il change : mes prévisions en dépendent.' }[a.type];
  }

  const AIDE = 'Je peux :\n• noter une dépense : « J’ai dépensé 65 € au supermarché hier », « 12 € à la boulangerie »\n• noter une rentrée : « J’ai reçu 1 500 € de salaire »\n• noter une dépense régulière : « Mon loyer est de 600 € par mois, le 5 »\n• noter un crédit : « Je dois 3 000 € à Cofidis, 120 € par mois, 19,9 % »\n• suivre un projet : « Je veux mettre 1 000 € de côté pour les vacances en juillet »\n• répondre sur vos chiffres : « Combien il me reste ? », « Est-ce que je vais être à découvert ? », « Où part mon argent ? », « Combien j’ai dépensé en courses le mois dernier ? », « Quels sont mes abonnements ? », « Combien je peux épargner ? »\n• conseiller : « Comment payer moins d’électricité ? », « Où faire des économies ? »\n• expliquer : « C’est quoi le TAEG ? », « Explique la règle 50/30/20 », « Comment résilier une assurance ? »\n• vous dire ce qu’il me manque : « Que dois-tu savoir de moi ? »\nJe vous demande toujours confirmation avant d’enregistrer.';

  // Emplacement prévu pour un modèle de langage (désactivé : budget 0 €, et aucune donnée ne quitte l'appareil vers un tiers).
  const adaptateurModele = { actif: false, comprendre: null };

  const API = { creer, repondre, intention, question, montant, dateDe, categorie, libelle, frequence, resume, NOMS, nomCat, adaptateurModele, sansAccents, corrige };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else racine.MCDialogue = API;
})(typeof self !== 'undefined' ? self : this);
