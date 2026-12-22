// MONEY COACH — explications générales (définitions, modes d'emploi). Aucun chiffre personnel ici.
// Règle : information générale, pas un conseil financier personnalisé ; les montants légaux, taux et plafonds
// changent : on renvoie vers les sites officiels au lieu d'écrire un chiffre qui pourrait devenir faux.
(function (racine) {
  'use strict';
  const sa = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ');
  const VERIF = '\n(Information générale, à vérifier sur service-public.fr pour votre situation.)';

  const QUI = 'Je suis MONEY COACH, l’assistant budget de Mes heures. Je ne suis pas une intelligence artificielle : je fonctionne avec des règles et des calculs faits sur votre téléphone, à partir de ce que vous m’avez confié. Je ne devine rien, je ne vends rien et je n’envoie vos données à personne d’autre que votre espace sécurisé. Je ne remplace pas un conseiller financier.';

  // mots : termes qui déclenchent la fiche (2 points s'ils sont trouvés entiers, 1 point par mot partiel).
  const FAQ = {
    regle_503020: { titre: 'la règle 50/30/20', mots: ['50/30/20', '50 30 20', 'cinquante trente vingt', 'regle 50', 'repartition du budget', 'repartir mon budget'],
      texte: 'La règle 50/30/20 est un repère pour partager ses revenus du mois :\n• 50 % pour les besoins (logement, énergie, courses, transport, santé, assurances, crédits) ;\n• 30 % pour les envies (sorties, loisirs, abonnements de divertissement, shopping) ;\n• 20 % pour l’épargne et le remboursement anticipé des dettes.\nCe n’est pas une obligation : avec un petit revenu, les besoins dépassent souvent 50 %. L’onglet « Mes économies » compare vos vraies dépenses à ce repère.' },
    epargne_precaution: { titre: 'l’épargne de précaution', mots: ['epargne de precaution', 'fonds d urgence', 'matelas de securite', 'reserve de securite', 'coup dur', 'imprevu', 'imprevus'],
      texte: 'L’épargne de précaution est une réserve pour les coups durs (panne de voiture, frais de santé, perte de revenu). Repère courant : l’équivalent de 3 mois de dépenses indispensables, à mettre de côté petit à petit sur un livret disponible à tout moment. Commencer par un petit montant régulier (même 10 ou 20 € par mois) vaut mieux que d’attendre de pouvoir mettre beaucoup.' },
    taux_endettement: { titre: 'le taux d’endettement', mots: ['taux d endettement', 'endettement', 'capacite d emprunt', 'emprunter combien', 'combien emprunter'],
      texte: 'Le taux d’endettement = total des mensualités de crédit ÷ revenus mensuels × 100. Les banques regardent souvent un plafond autour d’un tiers des revenus pour accorder un crédit immobilier, mais la règle exacte dépend des recommandations en vigueur et de votre dossier. Plus ce taux est bas, plus il vous reste de marge chaque mois.' + VERIF },
    taeg: { titre: 'le TAEG', mots: ['taeg', 'taux annuel effectif global', 'taux effectif', 'cout total du credit', 'cout du credit'],
      texte: 'Le TAEG (taux annuel effectif global) est le coût total d’un crédit exprimé en pourcentage par an : intérêts, frais de dossier, assurance obligatoire et autres frais compris. C’est le bon chiffre pour comparer deux offres de crédit : à montant et durée égaux, le TAEG le plus bas coûte le moins cher. Il figure obligatoirement sur toute offre de crédit.' },
    avalanche: { titre: 'les méthodes avalanche et boule de neige', mots: ['avalanche', 'boule de neige', 'quelle dette rembourser', 'rembourser en premier', 'quelle dette d abord', 'ordre de remboursement'],
      texte: 'Deux méthodes pour rembourser plusieurs dettes, en payant toujours le minimum de chacune :\n• Avalanche : tout l’argent en plus va à la dette au taux le plus élevé. C’est la méthode qui coûte le moins d’intérêts.\n• Boule de neige : l’argent en plus va à la plus petite dette. On en solde une vite, ce qui motive.\nDans la carte « Dettes » de Mon argent, je compare les deux avec vos chiffres.' },
    agios: { titre: 'les agios et le découvert', mots: ['agios', 'decouvert', 'decouvert autorise', 'frais de decouvert', 'commission d intervention', 'frais d incident', 'incident bancaire'],
      texte: 'Les agios sont les intérêts que la banque prend quand le compte est à découvert. S’y ajoutent parfois des commissions d’intervention (par opération qui passe à découvert) et des frais de rejet. Ces frais sont plafonnés par la loi, et des plafonds plus bas existent pour les personnes en situation de fragilité financière. Regardez le détail des frais sur vos relevés ; je les repère aussi dans « Mes économies ».' + VERIF },
    base_zero: { titre: 'le budget base zéro', mots: ['base zero', 'budget zero', 'chaque euro', 'enveloppes', 'methode des enveloppes'],
      texte: 'Budget base zéro : en début de mois, on attribue chaque euro du revenu à une destination (loyer, courses, épargne, loisirs…) jusqu’à arriver à zéro « non attribué ». La méthode des enveloppes est la même idée avec un montant fixe par poste. Dans Mon argent, les plafonds par catégorie jouent le rôle des enveloppes.' },
    livret: { titre: 'les livrets d’épargne', mots: ['livret a', 'ldds', 'lep', 'livret d epargne', 'livret', 'ou placer', 'placer mon argent', 'taux du livret'],
      texte: 'Les livrets réglementés (Livret A, LDDS, LEP) sont sans risque, disponibles à tout moment et exonérés d’impôt. Le LEP, réservé aux revenus modestes, rapporte généralement le plus. Leurs taux et plafonds changent : je n’en écris aucun pour ne pas vous donner un chiffre périmé. Vérifiez les taux actuels et votre éligibilité au LEP sur service-public.fr. Je ne donne pas de conseil en placement.' },
    reste_a_vivre: { titre: 'le reste à vivre', mots: ['reste a vivre', 'reste pour vivre', 'ce qu il me reste', 'reste disponible'],
      texte: 'Le reste à vivre, c’est ce qui reste après avoir payé les charges fixes (loyer, énergie, crédits, assurances, abonnements) : c’est l’argent pour les courses, les déplacements, les imprévus et les loisirs. En haut de « Mon argent », « Reste disponible ce mois-ci » le calcule avec vos rentrées et dépenses déjà notées et les prélèvements à venir.' },
    surendettement: { titre: 'le surendettement', mots: ['surendettement', 'surendette', 'commission de surendettement', 'banque de france', 'je n arrive plus a payer', 'trop de dettes', 'je ne peux plus payer'],
      texte: 'Si vous n’arrivez plus à payer vos dettes malgré vos efforts, vous pouvez déposer gratuitement un dossier de surendettement auprès de la Banque de France. Une commission étudie votre situation et peut étaler, réduire ou dans certains cas effacer des dettes. Des associations (Crésus, points conseil budget) aident gratuitement à monter le dossier. Les liens officiels sont dans l’onglet Money coach.' + VERIF },
    resiliation: { titre: 'résilier un contrat ou un abonnement', mots: ['resilier', 'resiliation', 'loi hamon', 'loi chatel', 'arreter un abonnement', 'annuler un abonnement', 'stopper un abonnement', 'resilier en 3 clics', 'trois clics', 'changer d assurance', 'changer de mutuelle'],
      texte: 'Bons réflexes pour résilier :\n• Beaucoup de contrats souscrits en ligne se résilient aussi en ligne, avec un bouton de résiliation prévu par la loi (« résiliation en 3 clics »).\n• Après un an de contrat, la plupart des assurances auto, habitation et complémentaires santé peuvent être résiliées à tout moment ; le nouvel assureur fait souvent les démarches.\n• Les box et forfaits sans engagement se résilient à tout moment ; avec engagement, des frais peuvent s’appliquer.\nGardez une preuve (courriel, capture). Les règles exactes dépendent du contrat.' + VERIF },
    prelevement: { titre: 'contester un prélèvement', mots: ['prelevement', 'contester', 'prelevement non autorise', 'remboursement prelevement', 'opposition'],
      texte: 'Un prélèvement SEPA autorisé peut être contesté auprès de votre banque pendant 8 semaines après le débit, sans avoir à vous justifier. Un prélèvement non autorisé peut être contesté beaucoup plus longtemps. Vous pouvez aussi faire opposition à un créancier pour bloquer ses prochains prélèvements. Demandez-le à votre banque, en agence ou dans son appli.' + VERIF },
    aides: { titre: 'les aides auxquelles vous avez peut-être droit', mots: ['aides', 'aide sociale', 'mes droits', 'a quoi j ai droit', 'apl', 'prime d activite', 'rsa', 'cheque energie', 'mes droits', 'simulateur'],
      texte: 'Pour savoir à quelles aides vous avez droit (logement, prime d’activité, chèque énergie, complémentaire santé solidaire…), le simulateur officiel mesdroitssociaux.gouv.fr fait le point en quelques minutes, gratuitement. Le lien est dans l’onglet Money coach. Je ne calcule pas moi-même les droits : les règles changent souvent.' },
    budget: { titre: 'faire un budget', mots: ['faire un budget', 'commencer un budget', 'tenir un budget', 'gerer mon argent', 'gerer mon budget', 'par ou commencer', 'comment commencer', 'organiser mes finances'],
      texte: 'Pour faire un budget en 4 étapes :\n1. Notez vos rentrées régulières (salaire, aides) et vos charges fixes (loyer, énergie, assurances, crédits, abonnements). Dites-le-moi simplement : « Mon loyer est de 600 € par mois ».\n2. Importez un relevé bancaire (PDF, photo, Excel…) ou notez vos dépenses au fil de l’eau.\n3. Fixez des plafonds pour les postes qui dérapent (courses, restaurant, loisirs).\n4. Regardez chaque semaine « Mes économies » et cochez une piste à la fois.' },
  };

  const TUTO = {
    import: 'Pour importer un relevé : onglet « Mon argent », carte « Dernières opérations », bouton « Importer un relevé ». Vous pouvez choisir :\n• le PDF envoyé par votre banque ;\n• une photo ou une capture d’écran du relevé (bien à plat, bien éclairée) ;\n• un export Excel, OpenOffice, CSV, OFX, QIF ou XML depuis l’espace en ligne de votre banque.\nTout est lu sur votre téléphone, rien n’est envoyé ailleurs. Je vous montre ensuite chaque ligne : décochez ce qui ne va pas, corrigez le sens ou la catégorie, puis « Enregistrer la sélection ».',
    economies: 'L’onglet « Mes économies » fonctionne en 3 temps :\n1. Le bilan : il compare vos dépenses à vos revenus et au repère 50/30/20.\n2. Les pistes : des idées calculées avec VOS chiffres (frais bancaires, abonnements, postes qui dépassent la moyenne). Pour chacune : « Je le fais » si vous vous lancez, « Non » si elle ne vous convient pas.\n3. Le suivi : les pistes engagées, à cocher « C’est fait » quand c’est réglé ; le total économisé s’additionne.\nPlus vous me donnez d’informations (relevé, charges, abonnements), plus les pistes sont précises.',
    plafond: 'Pour fixer un plafond : onglet « Mon argent », carte « Ce mois-ci par catégorie », bouton « Fixer un plafond ». Choisissez une catégorie de dépense (par exemple « Courses › Boulangerie » ou « Courses » en entier) et un montant par mois. La barre devient rouge quand vous dépassez. Les rentrées d’argent (salaire, aides) ne se mettent pas en plafond : ajoutez-les dans « Rentrées et charges régulières ».',
  };

  // Recherche la fiche la plus proche d'une question. score : 2 = expression trouvée, 1 = mots partiels.
  function chercher(texte) {
    const t = ' ' + sa(texte).replace(/[^a-z0-9/ ]/g, ' ').replace(/\s+/g, ' ') + ' ';
    let best = null;
    for (const [cle, f] of Object.entries(FAQ)) {
      let score = 0;
      for (const m of f.mots) {
        const mm = sa(m);
        if (t.includes(' ' + mm + ' ') || (mm.includes('/') && t.includes(mm))) score = Math.max(score, 2 + mm.split(' ').length / 10);
        else {
          const parts = mm.split(' ').filter((p) => p.length >= 5);
          if (parts.length && parts.every((p) => t.includes(' ' + p))) score = Math.max(score, 1);
        }
      }
      if (score && (!best || score > best.score)) best = { cle, score };
    }
    return best;
  }

  // Conseils par poste de dépense (texte général ; les chiffres personnels sont ajoutés par l'interface).
  const CONSEILS = {
    courses: ['Faire une liste avant de partir et s’y tenir (les achats non prévus pèsent lourd).', 'Comparer le prix au kilo, pas le prix du paquet ; les marques de distributeur coûtent souvent moins cher.', 'Faire un seul gros plein par semaine plutôt que plusieurs petits passages.', 'Le drive évite les tentations des rayons.', 'Cuisiner en plus grande quantité et congeler.'],
    restaurant: ['Fixer un plafond mensuel pour les restaurants et livraisons.', 'Préparer son déjeuner la veille quelques jours par semaine.', 'Les frais de livraison et de service s’ajoutent vite : aller chercher soi-même.'],
    energie: ['Baisser le chauffage de 1 °C réduit nettement la facture.', 'Vérifier que la puissance de votre compteur n’est pas trop élevée (abonnement plus cher).', 'Comparer les offres d’électricité et de gaz avec le comparateur public du médiateur national de l’énergie, sur energie-info.fr.', 'Programmer le chauffe-eau en heures creuses si vous avez cette option.'],
    telephone_internet: ['Comparer votre forfait mobile aux offres sans engagement : un forfait avec moins de données suffit souvent.', 'Vérifier si votre box est encore au prix promotionnel ou si le prix a augmenté.', 'Appeler le service « résiliation » de l’opérateur fait souvent apparaître une offre moins chère.'],
    abonnements: ['Faire la liste de tous les abonnements et noter la dernière fois que vous les avez utilisés.', 'Ne garder qu’une plateforme vidéo à la fois et alterner.', 'Vérifier les essais gratuits devenus payants.', 'Les offres familiales partagées reviennent moins cher par personne.'],
    transport: ['Comparer les prix des stations (le carburant varie beaucoup d’une station à l’autre).', 'Vérifier la pression des pneus : des pneus sous-gonflés font consommer plus.', 'Le covoiturage domicile-travail partage les frais.', 'Votre employeur prend peut-être en charge une partie de l’abonnement de transport en commun.'],
    assurance: ['Comparer chaque année : après un an de contrat, beaucoup d’assurances se résilient à tout moment.', 'Vérifier les doublons (assurance de carte bancaire, garanties déjà incluses ailleurs).', 'Augmenter la franchise baisse la cotisation, si vous pouvez assumer un petit sinistre.'],
    banque: ['Regarder le détail des frais sur vos relevés (carte, tenue de compte, commissions).', 'Les banques en ligne proposent souvent une carte et un compte gratuits sous conditions.', 'En cas de frais d’incident répétés, demander un geste commercial ou l’offre spécifique pour clients fragiles.'],
    credit: ['Rembourser en priorité le crédit au taux le plus élevé (souvent un crédit renouvelable).', 'Un rachat ou un regroupement de crédits n’est intéressant que si le coût total baisse : comparer le TAEG.', 'Pour le crédit immobilier, l’assurance emprunteur peut être changée : cela peut faire baisser la mensualité.'],
    loisirs: ['Fixer une enveloppe loisirs par mois.', 'Regarder les tarifs réduits (cinéma en semaine, cartes jeunes, médiathèque gratuite).'],
    shopping: ['Attendre 48 heures avant un achat non prévu.', 'Se désabonner des lettres promotionnelles qui donnent envie d’acheter.', 'Regarder le reconditionné et l’occasion.'],
    habitudes: ['Noter chaque dépense de tabac, d’alcool ou de jeux pendant un mois : voir le total motive.', 'Pour arrêter de fumer, un accompagnement gratuit existe (Tabac Info Service, 39 89).', 'Si le jeu devient difficile à contrôler : Joueurs Info Service, 09 74 75 13 13.'],
    sante: ['Vérifier que votre complémentaire santé correspond à vos besoins réels.', 'Les médicaments génériques coûtent moins cher.', 'Selon vos revenus, la complémentaire santé solidaire peut être gratuite ou à petit prix : vérifier sur mesdroitssociaux.gouv.fr.'],
    logement: ['Selon vos revenus, une aide au logement est peut-être possible : vérifier sur mesdroitssociaux.gouv.fr.', 'Vérifier la régularisation des charges locatives.'],
    enfants: ['Bourses, allocation de rentrée scolaire : vérifier vos droits sur mesdroitssociaux.gouv.fr.', 'Le matériel et les vêtements d’occasion conviennent bien aux enfants qui grandissent vite.'],
    animaux: ['Comparer les prix de l’alimentation au kilo.', 'Une assurance animale n’est utile que si elle couvre ce dont vous avez vraiment besoin.'],
    voyages: ['Réserver tôt et rester souple sur les dates.', 'Fixer un budget vacances et l’épargner chaque mois à l’avance.'],
  };

  const API = { QUI, FAQ, TUTO, CONSEILS, chercher };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else racine.MCConnaissances = API;
})(typeof self !== 'undefined' ? self : this);
