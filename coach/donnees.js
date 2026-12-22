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
  };

  // ---------- Serveur ----------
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
  };

  base.api = demo ? demoApi : serveurApi;
  base.demo = demo;
  base.erreur = erreur;
  base.TABLES = TABLES;
  racine.MCDonnees = base;
})(self);
