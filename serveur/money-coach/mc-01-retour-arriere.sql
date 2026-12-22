-- MONEY COACH — retour arrière de la migration 01.
-- ATTENTION : efface toutes les données MONEY COACH (tables mc_*). Les tables de MES HEURES ne sont pas touchées.
-- Pour seulement couper l'accès sans rien effacer : select public.mc_activer(false);  (interrupteur)
begin;
drop table if exists public.mc_flux, public.mc_recurrents, public.mc_dettes, public.mc_objectifs, public.mc_budgets,
  public.mc_economies, public.mc_memoire, public.mc_recommandations, public.mc_droits, public.mc_journal, public.mc_config cascade;
drop function if exists public.mc_etat(), public.mc_activer(boolean), public.mc_exporter(), public.mc_effacer(text, boolean),
  public.mc_journal_lire(int), public.mc_trace_ecriture(), public.mc_tracer(text, text), public.mc_maj(),
  public.mc_acces(), public.mc_session_sure(), public.mc_admin_mfa();
commit;
