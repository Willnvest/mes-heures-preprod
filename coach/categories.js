// MONEY COACH — catégories et sous-catégories (partagées par le dialogue, le moteur et l'interface).
// Une catégorie s'enregistre « parent » ou « parent.sous » (ex. « courses.boucherie »), 40 caractères au plus.
// groupe : besoin (indispensable), envie, epargne, revenu. Les mots-clés sont sans accents, en minuscules.
(function (racine) {
  'use strict';
  const C = {
    courses: { nom: 'Courses', groupe: 'besoin', mots: ['courses', 'alimentation'], sous: {
      grande_surface: ['Grande surface', ['supermarche', 'hypermarche', 'carrefour', 'leclerc', 'auchan', 'intermarche', 'super u', 'hyper u', 'geant casino', 'cora', 'monoprix', 'franprix', 'carrefour market', 'carrefour city', 'spar', 'vival', 'netto', 'leader price', 'grand frais', 'picard']],
      discount: ['Magasin discount', ['lidl', 'aldi', 'action', 'norma']],
      boucherie: ['Boucherie, charcuterie', ['boucher', 'boucherie', 'charcuterie', 'charcutier', 'traiteur', 'volailler', 'viande']],
      poissonnerie: ['Poissonnerie', ['poissonnier', 'poissonnerie', 'poisson']],
      boulangerie: ['Boulangerie, pâtisserie', ['boulanger', 'boulangerie', 'patisserie', 'pain', 'viennoiseries']],
      epicerie: ['Épicerie', ['epicerie', 'epicier', 'superette', 'alimentation generale']],
      primeur: ['Fruits, légumes, marché', ['primeur', 'marche', 'fruits', 'legumes', 'maraicher']],
      fromagerie: ['Fromagerie, crèmerie', ['fromager', 'fromagerie', 'cremerie', 'fromage']],
      bio: ['Magasin bio', ['biocoop', 'naturalia', 'la vie claire', 'bio c bon', 'magasin bio']],
      drive: ['Drive, livraison de courses', ['drive', 'livraison de courses', 'chronodrive']],
      boissons: ['Boissons, cave', ['cave', 'caviste', 'boissons']],
    } },
    restaurant: { nom: 'Restaurants, repas dehors', groupe: 'envie', mots: [], sous: {
      restaurant: ['Restaurant', ['restaurant', 'resto', 'brasserie', 'bistrot', 'creperie', 'pizzeria', 'pizza', 'sushi']],
      fast_food: ['Restauration rapide', ['mcdo', 'mcdonald', 'burger king', 'burger', 'kfc', 'quick', 'kebab', 'tacos', 'fast food', 'subway', 'five guys']],
      livraison: ['Livraison de repas', ['uber eats', 'deliveroo', 'just eat']],
      cafe_bar: ['Café, bar', ['cafe', 'bar', 'starbucks', 'pub']],
      repas_travail: ['Repas au travail', ['cantine du travail', 'self', 'ticket resto', 'sandwich', 'snack']],
    } },
    logement: { nom: 'Logement', groupe: 'besoin', mots: ['logement'], sous: {
      loyer: ['Loyer', ['loyer', 'bailleur']],
      charges: ['Charges, copropriété', ['charges de copro', 'syndic', 'copropriete', 'copro']],
      entretien: ['Entretien, travaux', ['travaux', 'bricolage', 'leroy merlin', 'castorama', 'brico', 'plombier', 'electricien', 'serrurier']],
      equipement: ['Meubles, électroménager', ['ikea', 'conforama', 'meuble', 'meubles', 'electromenager']],
      menage: ['Produits ménagers', ['produits menagers', 'lessive']],
    } },
    energie: { nom: 'Énergie, eau', groupe: 'besoin', mots: ['energie'], sous: {
      electricite: ['Électricité', ['electricite', 'edf', 'enercoop', 'ekwateur', 'octopus energy']],
      gaz: ['Gaz', ['gaz', 'engie', 'grdf']],
      eau: ['Eau', ['eau', 'veolia', 'suez', 'saur']],
      chauffage: ['Fioul, bois, granulés', ['fioul', 'granules', 'pellets', 'bois de chauffage']],
    } },
    telephone_internet: { nom: 'Téléphone, internet', groupe: 'besoin', mots: ['telephone', 'orange', 'sfr', 'bouygues', 'free'], sous: {
      mobile: ['Forfait mobile', ['forfait', 'mobile', 'portable', 'sosh', 'red by sfr', 'free mobile', 'b and you', 'prixtel', 'lebara', 'lycamobile', 'la poste mobile']],
      internet: ['Box internet', ['box', 'internet', 'fibre', 'adsl', 'livebox', 'freebox', 'bbox']],
      fixe: ['Téléphone fixe', ['telephone fixe', 'ligne fixe']],
      achat: ['Achat de téléphone', ['iphone', 'smartphone']],
    } },
    abonnements: { nom: 'Abonnements', groupe: 'envie', mots: ['abonnement', 'abonnements'], sous: {
      video: ['Vidéo, streaming', ['netflix', 'disney', 'prime video', 'canal', 'ocs', 'paramount', 'apple tv', 'hbo max', 'molotov', 'dazn', 'bein']],
      musique: ['Musique', ['spotify', 'deezer', 'apple music', 'youtube music', 'qobuz']],
      presse: ['Presse, magazines', ['journal', 'presse', 'magazine', 'cafeyn']],
      cloud: ['Stockage, logiciels', ['icloud', 'google one', 'dropbox', 'onedrive', 'microsoft 365', 'office 365', 'adobe', 'chatgpt', 'antivirus', 'vpn']],
      jeux: ['Jeux vidéo', ['playstation plus', 'ps plus', 'game pass', 'nintendo online']],
      sport: ['Salle de sport', ['salle de sport', 'basic fit', 'fitness park', 'keep cool', 'neoness', 'orange bleue']],
      livraison: ['Livraison, achats', ['amazon prime', 'prime']],
      autre: ['Autre abonnement', []],
    } },
    transport: { nom: 'Transport', groupe: 'besoin', mots: ['transport', 'voiture'], sous: {
      carburant: ['Carburant', ['essence', 'carburant', 'gasoil', 'gazole', 'diesel', 'plein', 'station service', 'esso', 'shell', 'avia']],
      recharge: ['Recharge électrique', ['recharge', 'borne', 'ionity', 'superchargeur']],
      commun: ['Transports en commun', ['bus', 'metro', 'tram', 'navigo', 'rer', 'ticket de bus', 'ticket de metro']],
      train: ['Train, avion', ['train', 'sncf', 'ouigo', 'tgv', 'ter', 'avion', 'billet d avion', 'easyjet', 'ryanair', 'air france']],
      peage_parking: ['Péage, parking', ['peage', 'autoroute', 'parking', 'stationnement', 'sanef', 'aprr', 'indigo']],
      entretien: ['Entretien, réparation', ['garage', 'pneu', 'pneus', 'vidange', 'controle technique', 'norauto', 'feu vert', 'midas', 'speedy', 'carrosserie', 'reparation voiture']],
      taxi: ['Taxi, VTC', ['taxi', 'uber', 'bolt', 'heetch', 'vtc']],
      location: ['Location, autopartage', ['location de voiture', 'getaround', 'europcar', 'hertz', 'sixt']],
      velo: ['Vélo, trottinette', ['velo', 'trottinette', 'velib']],
    } },
    sante: { nom: 'Santé', groupe: 'besoin', mots: ['sante'], sous: {
      pharmacie: ['Pharmacie', ['pharmacie', 'medicament', 'medicaments']],
      medecin: ['Médecin', ['medecin', 'docteur', 'generaliste', 'specialiste', 'consultation', 'doctolib']],
      dentiste: ['Dentiste', ['dentiste', 'orthodontiste']],
      optique: ['Optique', ['opticien', 'lunettes', 'lentilles', 'optique']],
      soins: ['Kiné, autres soins', ['kine', 'kinesitherapeute', 'osteo', 'osteopathe', 'psy', 'psychologue', 'infirmier', 'podologue']],
      hopital: ['Hôpital, analyses', ['hopital', 'clinique', 'laboratoire', 'analyses', 'radiologie']],
    } },
    assurance: { nom: 'Assurances', groupe: 'besoin', mots: ['assurance', 'assurances', 'maif', 'macif', 'axa', 'matmut', 'allianz', 'groupama', 'gmf', 'maaf', 'mma', 'direct assurance'], sous: {
      habitation: ['Habitation', ['assurance habitation', 'multirisque habitation']],
      auto: ['Auto, moto', ['assurance auto', 'assurance voiture', 'assurance moto']],
      mutuelle: ['Mutuelle santé', ['mutuelle', 'complementaire sante']],
      prevoyance: ['Prévoyance, obsèques', ['prevoyance', 'obseques']],
      emprunteur: ['Assurance de prêt', ['assurance emprunteur', 'assurance de pret']],
      autre: ['Autre assurance', ['assurance telephone', 'assurance scolaire']],
    } },
    credit: { nom: 'Crédits', groupe: 'besoin', mots: ['credit', 'pret', 'mensualite'], sous: {
      immobilier: ['Crédit immobilier', ['credit immobilier', 'pret immobilier', 'pret immo']],
      consommation: ['Crédit conso', ['credit conso', 'pret perso', 'pret personnel', 'cofidis', 'sofinco', 'cetelem', 'oney', 'floa', 'franfinance', 'younited']],
      auto: ['Crédit auto, LOA', ['credit auto', 'loa', 'lld', 'leasing']],
      fractionne: ['Paiement en plusieurs fois', ['paiement en 3 fois', 'paiement en 4 fois', 'alma', 'klarna']],
      renouvelable: ['Crédit renouvelable', ['revolving', 'credit renouvelable', 'reserve d argent']],
    } },
    enfants: { nom: 'Enfants', groupe: 'besoin', mots: ['enfant', 'enfants', 'bebe'], sous: {
      garde: ['Garde, crèche', ['creche', 'nounou', 'assistante maternelle', 'baby sitting', 'babysitting', 'garderie']],
      ecole: ['École, cantine', ['ecole', 'cantine', 'fournitures scolaires', 'college', 'lycee', 'periscolaire']],
      activites: ['Activités', ['centre aere', 'colonie', 'conservatoire']],
      puericulture: ['Couches, puériculture', ['couches', 'lait bebe', 'puericulture']],
      vetements: ['Vêtements enfants', ['okaidi', 'vertbaudet']],
      argent_poche: ['Argent de poche', ['argent de poche']],
      pension: ['Pension alimentaire', ['pension alimentaire']],
    } },
    animaux: { nom: 'Animaux', groupe: 'besoin', mots: ['chien', 'chat', 'animal', 'animaux'], sous: {
      nourriture: ['Nourriture, animalerie', ['croquettes', 'animalerie', 'maxi zoo', 'truffaut']],
      veterinaire: ['Vétérinaire', ['veterinaire', 'veto']],
      soins: ['Toilettage, garde', ['toilettage', 'pension pour animaux']],
    } },
    loisirs: { nom: 'Loisirs, sorties', groupe: 'envie', mots: ['loisirs', 'sortie', 'sorties'], sous: {
      sorties: ['Sorties, spectacles', ['cinema', 'concert', 'theatre', 'spectacle', 'musee', 'bowling', 'soiree', 'parc d attractions']],
      sport: ['Sport, club', ['club de sport', 'licence', 'sport', 'piscine', 'equitation']],
      culture: ['Livres, culture', ['livre', 'livres', 'fnac', 'librairie', 'cultura', 'manga']],
      jeux: ['Jeux, jouets', ['jeu', 'jeux', 'jouet', 'jouets', 'console', 'king jouet', 'steam']],
      hobbies: ['Hobbies, jardin', ['peinture', 'couture', 'jardin', 'jardinage', 'peche', 'photo']],
    } },
    shopping: { nom: 'Shopping, maison', groupe: 'envie', mots: ['shopping'], sous: {
      vetements: ['Vêtements, chaussures', ['vetement', 'vetements', 'chaussures', 'zara', 'h&m', 'primark', 'kiabi', 'celio', 'jules', 'shein', 'vinted', 'zalando']],
      high_tech: ['High-tech', ['darty', 'ordinateur', 'tablette', 'casque', 'apple store', 'ldlc']],
      maison: ['Maison, déco', ['deco', 'decoration', 'maisons du monde', 'gifi', 'foir fouille', 'hema']],
      beaute: ['Coiffeur, beauté', ['coiffeur', 'coiffure', 'barbier', 'esthetique', 'sephora', 'nocibe', 'parfum', 'maquillage', 'onglerie']],
      hygiene: ['Hygiène', ['hygiene', 'shampoing', 'dentifrice', 'rasoir']],
      en_ligne: ['Achats en ligne', ['amazon', 'cdiscount', 'aliexpress', 'temu', 'ebay', 'leboncoin']],
      sport_materiel: ['Matériel de sport', ['decathlon', 'intersport', 'go sport']],
    } },
    voyages: { nom: 'Vacances, voyages', groupe: 'envie', mots: ['vacances', 'voyage', 'voyages'], sous: {
      hebergement: ['Hébergement', ['hotel', 'airbnb', 'camping', 'gite', 'booking', 'location de vacances']],
      transport: ['Trajets de vacances', ['ferry', 'croisiere']],
      activites: ['Activités sur place', ['excursion', 'visite guidee']],
    } },
    cadeaux: { nom: 'Cadeaux, dons', groupe: 'envie', mots: [], sous: {
      cadeaux: ['Cadeaux', ['cadeau', 'cadeaux', 'anniversaire', 'noel', 'fete des meres', 'fete des peres']],
      dons: ['Dons, associations', ['don', 'dons', 'association', 'restos du coeur', 'croix rouge']],
    } },
    habitudes: { nom: 'Tabac, alcool, jeux d’argent', groupe: 'envie', mots: [], sous: {
      tabac: ['Tabac, vapotage', ['tabac', 'cigarettes', 'cigarette', 'vape', 'vapoteuse', 'e liquide', 'buraliste']],
      alcool: ['Alcool', ['alcool', 'biere', 'bieres', 'vin', 'apero', 'whisky', 'rhum']],
      jeux_argent: ['Jeux d’argent', ['fdj', 'loto', 'pmu', 'paris sportifs', 'pari sportif', 'betclic', 'winamax', 'unibet', 'grattage', 'euromillions']],
    } },
    banque: { nom: 'Banque, frais', groupe: 'besoin', mots: ['banque'], sous: {
      frais: ['Frais bancaires', ['frais bancaires', 'frais de tenue', 'tenue de compte', 'commission', 'frais retrait', 'fraisretrait', 'frais nickel', 'frais de retrait', 'cotisation nickel']],
      frais_transfert: ['Frais de transfert entre comptes', ['frais credit compte', 'frais de transfert', 'frais transfert', 'frais de virement', 'frais virement', 'frais rechargement', 'frais de rechargement']],
      agios: ['Agios, découvert', ['agios', 'interets debiteurs', 'commission d intervention']],
      carte: ['Cotisation carte', ['cotisation carte', 'cotisation cb']],
      incidents: ['Rejets, incidents', ['rejet de prelevement', 'incident', 'frais de rejet']],
    } },
    impots: { nom: 'Impôts, taxes', groupe: 'besoin', mots: [], sous: {
      revenu: ['Impôt sur le revenu', ['impot sur le revenu', 'prelevement a la source', 'dgfip', 'impot', 'impots']],
      fonciere: ['Taxe foncière', ['taxe fonciere']],
      habitation: ['Taxe d’habitation', ['taxe d habitation']],
      amendes: ['Amendes', ['amende', 'contravention', 'antai']],
      autre: ['Autres taxes', ['taxe', 'urssaf']],
    } },
    epargne: { nom: 'Épargne (virements)', groupe: 'epargne', mots: ['epargne'], sous: {
      livret: ['Livret', ['livret a', 'ldds', 'lep', 'livret']],
      assurance_vie: ['Assurance vie', ['assurance vie']],
      placements: ['Placements', ['pea', 'bourse', 'crypto', 'scpi', 'plan epargne retraite', 'money coach', 'moneycoach']],
      transfert: ['Vers un autre compte à moi', ['revolut', 'n26', 'wise', 'vers mon compte', 'vers mon autre compte', 'compte secondaire']],
    } },
    autre: { nom: 'Autre', groupe: 'envie', mots: [], sous: {
      retrait: ['Retrait d’espèces', ['retrait', 'dab', 'distributeur', 'especes', 'liquide']],
      virement: ['Virement à un proche', ['envoi d argent', 'lydia', 'paylib', 'wero']],
      pret: ['Prêt à un proche (argent prêté)', ['pret accorde', 'argent prete', 'j ai prete', 'avance a un proche']],
      divers: ['Divers', []],
    } },
    // ---- Rentrées d'argent ----
    salaire: { nom: 'Salaire', groupe: 'revenu', mots: [], sous: {
      salaire: ['Salaire', ['salaire', 'paie', 'paye', 'fiche de paie', 'virement employeur', 'acompte']],
      primes: ['Primes, heures supplémentaires', ['prime', 'primes', 'heures sup', 'heures supplementaires', '13e mois', 'treizieme mois']],
      interim: ['Intérim, missions', ['interim', 'mission', 'manpower', 'adecco', 'randstad', 'synergie', 'start people', 'crit']],
      independant: ['Activité indépendante', ['facture', 'client', 'auto entrepreneur', 'micro entreprise']],
    } },
    aides: { nom: 'Aides, allocations', groupe: 'revenu', mots: ['aide', 'aides', 'allocation', 'allocations'], sous: {
      caf: ['CAF', ['caf', 'allocations familiales', 'apl', 'als', 'alf']],
      prime_activite: ['Prime d’activité', ['prime d activite']],
      chomage: ['Chômage', ['chomage', 'pole emploi', 'france travail']],
      rsa: ['RSA', ['rsa']],
      retraite: ['Retraite, pension', ['retraite', 'pension', 'carsat', 'agirc arrco']],
      autre: ['Autre aide', ['aah', 'bourse', 'indemnites journalieres']],
    } },
    autres_revenus: { nom: 'Autres rentrées', groupe: 'revenu', mots: [], sous: {
      remboursement: ['Remboursements', ['remboursement', 'rembourse', 'avoir', 'cpam', 'ameli', 'mutuelle']],
      vente: ['Ventes', ['vente', 'vendu', 'vinted', 'leboncoin', 'ebay']],
      loyers: ['Loyers perçus', ['loyer percu', 'locataire']],
      pension: ['Pension alimentaire reçue', ['pension alimentaire', 'aripa']],
      cadeau: ['Argent reçu en cadeau', ['cadeau', 'etrennes']],
      interets: ['Intérêts, dividendes', ['interets', 'dividendes']],
      virement: ['Virement reçu', ['virement recu', 'vir recu', 'virement de']],
      transfert: ['Depuis un autre compte à moi', ['credit compte par carte', 'rechargement', 'revolut', 'n26', 'wise', 'depuis mon compte', 'depuis mon autre compte', 'compte secondaire']],
    } },
  };

  const sansAccents = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ');
  const parent = (c) => String(c || 'autre').split('.')[0];
  const existe = (c) => { const [p, s] = String(c || '').split('.'); return !!C[p] && (!s || !!C[p].sous[s]); };
  const groupe = (c) => (C[parent(c)] || C.autre).groupe;
  const estRevenu = (c) => groupe(c) === 'revenu';
  function nom(c, court) {
    const [p, s] = String(c || 'autre').split('.');
    const P = C[p];
    if (!P) return String(c || 'Autre');
    if (!s || !P.sous[s]) return P.nom;
    return court ? P.sous[s][0] : P.nom + ' › ' + P.sous[s][0];
  }
  // Liste plate pour les menus : [{ cle, nom, parent, niveau }]
  function liste(filtre) {
    const out = [];
    for (const [p, P] of Object.entries(C)) {
      if (filtre === 'depenses' && P.groupe === 'revenu') continue;
      if (filtre === 'revenus' && P.groupe !== 'revenu') continue;
      out.push({ cle: p, nom: P.nom, parent: p, niveau: 0 });
      for (const [s, [n]] of Object.entries(P.sous)) out.push({ cle: p + '.' + s, nom: n, parent: p, niveau: 1 });
    }
    return out;
  }

  // Reconnaissance par mots-clés : le mot-clé le plus long gagne ; sous-catégorie si possible.
  // sens : 'sortie' → seulement les dépenses ; 'entree' → seulement les rentrées ; sinon tout.
  let INDEX = null;
  function index() {
    if (INDEX) return INDEX;
    INDEX = [];
    const ajoute = (mot, cle) => { const m = sansAccents(mot); INDEX.push({ m, cle, re: new RegExp('(?:^|[^a-z0-9])' + m.replace(/[.*+?^${}()|[\]\\&]/g, '\\$&') + 's?(?:[^a-z0-9]|$)') }); };
    for (const [p, P] of Object.entries(C)) {
      for (const m of P.mots) ajoute(m, p);
      for (const [s, [, mots]] of Object.entries(P.sous)) for (const m of mots) ajoute(m, p + '.' + s);
    }
    return INDEX;
  }
  // Transfert entre ses propres comptes : l'argent change de place, ce n'est ni une dépense ni un revenu.
  const TRANSFERTS = ['epargne.transfert', 'autres_revenus.transfert'];
  const estTransfert = (c) => TRANSFERTS.includes(c);
  const BANQUES = '(?:revolut|n26|wise)';
  function reconnaitre(texte, sens) {
    const t = ' ' + sansAccents(texte) + ' ';
    let c = chercher(t, sens);
    if (sens !== 'entree' && c !== null && estTransfert(c)) {
      if (/\b(frais|commissions?)\b/.test(t)) return 'banque.frais_transfert';
      // « 20 € chez Lidl avec ma carte Revolut » est un achat, pas un transfert.
      c = chercher(t.replace(new RegExp('\\b(?:avec|par|sur|depuis|via)\\s+(?:ma |mon |la |le )?(?:carte |compte )?' + BANQUES + '\\b', 'g'), ' '), sens) || c;
    }
    // « VIREMENT DE REVOLUT » : le nom de l'autre compte compte plus que « virement de ».
    if (sens === 'entree' && c === 'autres_revenus.virement' && new RegExp('\\b' + BANQUES + '\\b').test(t)) return 'autres_revenus.transfert';
    return c;
  }
  function chercher(t, sens) {
    let meilleur = null, long = 0;
    for (const e of index()) {
      const rev = estRevenu(e.cle);
      if ((sens === 'sortie' && rev) || (sens === 'entree' && !rev)) continue;
      if (e.m.length > long && e.re.test(t)) { meilleur = e.cle; long = e.m.length; }
    }
    return meilleur;
  }
  // Un nom de catégorie tapé tel quel (« courses », « boucherie », « Téléphone, internet »).
  function parNom(texte, sens) {
    const t = sansAccents(texte).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) return null;
    for (const e of liste()) {
      if ((sens === 'sortie' && estRevenu(e.cle)) || (sens === 'entree' && !estRevenu(e.cle))) continue;
      const n = sansAccents(e.nom).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
      if (n === t || e.cle === t || e.cle.split('.').pop() === t.replace(/ /g, '_')) return e.cle;
    }
    return null;
  }

  const API = { ARBRE: C, parent, existe, groupe, estRevenu, estTransfert, nom, liste, reconnaitre, parNom, sansAccents };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else racine.MCCategories = API;
})(typeof self !== 'undefined' ? self : this);
