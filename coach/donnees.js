// MONEY COACH — couche de données.
// Mode « serveur » : Supabase, avec la session de l'application MES HEURES ouverte sur ce téléphone (même site,
// aucun jeton copié). Le serveur refuse tout sans administrateur + double authentification + module allumé (RLS).
// Mode « démonstration » : UNIQUEMENT sur l'ordinateur de développement (localhost), données fictives en mémoire,
// rien n'est écrit nulle part. Impossible à activer sur le site public.
(function (racine) {
  'use strict';
  const SB_URL = 'https://mrkplkaornwpowbfyhhy.supabase.co';
  const SB_KEY = 'sb_publishable_puRUUzZDzQfINhntLzO5yg_eDUlKa5P';
  const APP_KEY = 'sb-mrkplkaornwpowbfyhhy-auth-token';
  const TABLES = { flux: 'mc_flux', recurrents: 'mc_recurrents', dettes: 'mc_dettes', objectifs: 'mc_objectifs', budgets: 'mc_budgets',
    economies: 'mc_economies', memoire: 'mc_memoire', recommandations: 'mc_recommandations' };
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const demo = local && /[?&]demo\b/.test(location.search);

  let sb = null;
  const base = {};

  function erreur(e) {
    const m = String((e && (e.message || e.error_description)) || e || '');
    if (/ACCES_REFUSE|row-level security|permission denied|42501/i.test(m)) return 'Accès refusé par le serveur.';
    if (/CONFIRMATION/.test(m)) return 'Tapez exactement EFFACER pour confirmer.';
    if (/check constraint|violates/i.test(m)) return 'Valeur refusée par le serveur (montant ou champ invalide).';
    if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Pas de connexion Internet.';
    return 'Erreur : ' + m.slice(0, 120);
  }
  const verifier = ({ data, error }) => { if (error) throw new Error(erreur(error)); return data; };

  // ---------- Démonstration (mémoire seulement) ----------
  const memo = { actif: true, tables: {}, journal: [] };
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
  const demoApi = {
    mode: 'demonstration',
    async session() { return { email: 'demonstration@local' }; },
    async niveau() { return { aEntrer: false }; },
    async etat() { return { acces: memo.actif, actif: memo.actif, administrateur: true, aal: 'aal2' }; },
    async activer(v) { memo.actif = v; return this.etat(); },
    async charger() { const o = {}; for (const k of Object.keys(TABLES)) o[k] = (memo.tables[k] || []).map((x) => ({ ...x })); return o; },
    async ajouter(t, ligne) { const l = { id: uid(), created_at: new Date().toISOString(), ...ligne }; (memo.tables[t] = memo.tables[t] || []).push(l); return l; },
    async ajouterPlusieurs(t, lignes) { const out = []; for (const l of lignes) out.push(await this.ajouter(t, l)); return out; },
    async modifier(t, id, patch) { const l = (memo.tables[t] || []).find((x) => x.id === id); if (l) Object.assign(l, patch); return l; },
    async supprimer(t, id) { memo.tables[t] = (memo.tables[t] || []).filter((x) => x.id !== id); },
    async exporter() { return this.charger(); },
    async effacer(conf, exemple) { if (!exemple && conf !== 'EFFACER') throw new Error(erreur('CONFIRMATION')); let n = 0; for (const k of Object.keys(memo.tables)) { const av = memo.tables[k].length; memo.tables[k] = memo.tables[k].filter((x) => exemple && !x.essai); n += av - memo.tables[k].length; } return { lignes_effacees: n }; },
    async journal() { return [{ at: new Date().toISOString(), action: 'ouverture', objet: null }]; },
    async validerCode() { return true; },
    async iaEtat() { return null; }, // ni IA ni paiement en démonstration : rien n'est simulé
    async abonnement() { return null; },
    // Heures FICTIVES pour la démonstration : 4 mois de postes de 7 h en semaine, et 2 semaines à venir.
    async heures() {
      if (typeof defaultPayParams !== 'function') return null;
      const shifts = [], j = new Date(); j.setHours(12, 0, 0, 0);
      const fin = new Date(j); fin.setDate(fin.getDate() + 14);
      for (let d = new Date(j.getFullYear(), j.getMonth() - 3, 1, 12); d <= fin; d.setDate(d.getDate() + 1)) {
        const wd = d.getDay(); if (wd === 0 || wd === 6 || d.getDate() % 9 === 0) continue;
        const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
        shifts.push({ id: iso, date: iso, start: wd === 5 ? '06:00' : '08:00', end: wd === 5 ? '13:00' : '15:30', breaks: wd === 5 ? [] : [{ durationMin: 30, paid: false }], source: 'manual' });
      }
      return { etat: { shifts, params: [defaultPayParams('2000-01-01', 1231)], slips: {}, interim: true, agency: null }, detail: false, source: 'démonstration' };
    },
  };

  // ---------- Serveur ----------
  // Appel d'une fonction serveur : renvoie sa réponse, ou { refus } (jamais d'exception pour un refus).
  async function appeler(nom, corps) {
    const { data, error } = await sb.functions.invoke(nom, { body: corps });
    if (!error) return data || { refus: 'vide' };
    try { const j = await error.context.json(); if (j && j.refus) return { refus: j.refus }; } catch (e) { /* réponse illisible */ }
    return { refus: 'indisponible' };
  }
  const serveurApi = {
    mode: 'serveur',
    async session() {
      if (!racine.supabase) throw new Error('La bibliothèque de connexion n’a pas pu être chargée.');
      if (!sb) sb = racine.supabase.createClient(SB_URL, SB_KEY, { auth: { storageKey: APP_KEY, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
      const { data } = await sb.auth.getSession();
      return data.session ? { email: data.session.user.email } : null;
    },
    async niveau() {
      const { data } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      return { aEntrer: !!data && data.nextLevel === 'aal2' && data.currentLevel !== 'aal2', actuel: data && data.currentLevel, possible: data && data.nextLevel };
    },
    async validerCode(code) {
      const { data: fl, error } = await sb.auth.mfa.listFactors(); if (error) throw new Error(erreur(error));
      const f = ((fl && fl.totp) || []).find((x) => x.status === 'verified');
      if (!f) throw new Error('Aucune double authentification active sur ce compte. Activez-la dans le centre d’administration.');
      const r = await sb.auth.mfa.challengeAndVerify({ factorId: f.id, code: String(code).replace(/\D/g, '') });
      if (r.error) throw new Error('Code refusé. Vérifiez l’heure du téléphone et réessayez.');
      return true;
    },
    async etat() { return verifier(await sb.rpc('mc_etat')); },
    async activer(v) { return verifier(await sb.rpc('mc_activer', { p_actif: !!v })); },
    async charger() {
      const noms = Object.keys(TABLES);
      const res = await Promise.all(noms.map((k) => sb.from(TABLES[k]).select('*').order('created_at', { ascending: true }).limit(5000)));
      const o = {}; noms.forEach((k, i) => { o[k] = verifier(res[i]) || []; });
      return o;
    },
    async ajouter(t, ligne) { return verifier(await sb.from(TABLES[t]).insert(ligne).select().single()); },
    async ajouterPlusieurs(t, lignes) { return lignes.length ? verifier(await sb.from(TABLES[t]).insert(lignes).select()) : []; },
    async modifier(t, id, patch) { return verifier(await sb.from(TABLES[t]).update(patch).eq('id', id).select().single()); },
    async supprimer(t, id) { verifier(await sb.from(TABLES[t]).delete().eq('id', id)); },
    async exporter() { return verifier(await sb.rpc('mc_exporter')); },
    async effacer(conf, exemple) { return verifier(await sb.rpc('mc_effacer', { p_confirmation: conf || null, p_seulement_exemple: !!exemple })); },
    async journal() { return verifier(await sb.rpc('mc_journal_lire', { p_limite: 50 })); },
    // IA et abonnement (migration 02). Pas installés sur le serveur → null : le coach fonctionne avec ses règles.
    async iaEtat() { const r = await sb.rpc('mc_ia_etat'); return r.error ? null : r.data; },
    async iaRegler(v) { return verifier(await sb.rpc('mc_ia_regler', { p_active: !!v })); },
    async iaDemander(corps) { return appeler('coach-ia', corps); },
    async abonnement() { const r = await sb.rpc('mc_mon_abonnement'); return r.error ? null : r.data; },
    async creditsInfo() { const r = await sb.rpc('mc_ia_credits_info'); return r.error ? null : r.data; },
    // Licences à numéro unique et essai de 7 jours (migration 07).
    async licenceEtat() { const r = await sb.rpc('mc_licence_etat'); return r.error ? null : r.data; },
    async licenceProvisoire() { const r = await sb.rpc('mc_licence_provisoire'); return r.error ? null : r.data; },
    async licenceActiver(numero) { const r = await sb.rpc('mc_licence_activer', { p_numero: numero }); return r.error ? { ok: false, refus: 'INDISPONIBLE' } : r.data; },
    async paiement(action, formule) {
      const r = await appeler('coach-paiement', { action, formule: formule || undefined });
      if (r.refus) return r;
      // La page de paiement est toujours celle de Stripe : toute autre adresse est refusée.
      if (!/^https:\/\/(checkout|billing)\.stripe\.com\//.test(r.url || '')) return { refus: 'ADRESSE' };
      return r;
    },
    // Données de MES HEURES de la personne connectée (lecture seule) : d'abord celles de ce téléphone,
    // à condition qu'elles appartiennent bien à ce compte ; sinon sa propre ligne du compte (protégée côté serveur).
    async heures() {
      const { data } = await sb.auth.getSession();
      const uid = data && data.session && data.session.user && data.session.user.id;
      if (!uid) return null;
      let detail = false;
      try { detail = JSON.parse(localStorage.getItem('mes-heures:config') || 'null')?.flags?.moteur_detaille === true; } catch (e) { detail = false; }
      try {
        const loc = JSON.parse(localStorage.getItem('mes-heures:v2') || 'null');
        if (loc && loc.owner === uid && Array.isArray(loc.shifts)) return { etat: loc, detail, source: 'ce téléphone' };
      } catch (e) { /* copie locale illisible : on lit le compte */ }
      const r = await sb.from('user_data').select('state').eq('user_id', uid).maybeSingle();
      if (r.error || !r.data || !r.data.state) return null;
      return { etat: r.data.state, detail, source: 'votre compte' };
    },
  };

  base.api = demo ? demoApi : serveurApi;
  base.demo = demo;
  base.erreur = erreur;
  base.TABLES = TABLES;
  racine.MCDonnees = base;
})(self);
