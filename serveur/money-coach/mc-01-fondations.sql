-- MONEY COACH — migration 01 : fondations, isolation et bêta privée (administrateur seul).
-- À exécuter UNE fois, en une transaction. Retour arrière : mc-01-retour-arriere.sql.
-- Aucune table ni fonction existante de MES HEURES n'est modifiée : tout est préfixé « mc_ ».
--
-- Règle d'accès (imposée par le serveur, pas par l'interface) :
--   le module est ALLUMÉ (mc_config.actif)
--   ET la personne est listée dans public.admins
--   ET elle a un facteur de double authentification vérifié
--   ET sa session actuelle a passé la double authentification (aal2).
-- Toute autre personne, y compris un administrateur sans double authentification, ne voit aucune ligne
-- et ne peut rien écrire (RLS), même par appel direct à l'API.

begin;

-- 1. Configuration : interrupteur général (éteint à l'installation) et portée de la bêta.
create table public.mc_config (
  id         int primary key default 1 check (id = 1),
  actif      boolean not null default false,
  portee     text not null default 'admin' check (portee in ('admin')),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.mc_config (id) values (1);

-- 2. Contrôles d'accès.
create or replace function public.mc_admin_mfa() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select exists (select 1 from public.admins a where a.user_id = auth.uid())
     and exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
     and coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
$$;

-- Session « sûre » : si le compte a une double authentification, la session doit l'avoir passée (aal2).
-- Utilisée par l'export et l'effacement, possibles même module éteint (droits RGPD), mais jamais avec le mot de passe seul.
create or replace function public.mc_session_sure() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select auth.uid() is not null
     and (not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
          or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2');
$$;

create or replace function public.mc_acces() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select coalesce((select actif from public.mc_config where id = 1), false) and public.mc_admin_mfa();
$$;

-- 3. Journal des accès (aucun montant ni libellé : seulement qui, quoi, quand).
create table public.mc_journal (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  user_id uuid,
  action  text not null,
  objet   text
);
create index mc_journal_at on public.mc_journal (at desc);

create or replace function public.mc_tracer(p_action text, p_objet text) returns void
language sql security definer set search_path = public, auth as $$
  insert into public.mc_journal (user_id, action, objet) values (auth.uid(), left(p_action, 40), left(p_objet, 40));
$$;

create or replace function public.mc_trace_ecriture() returns trigger
language plpgsql security definer set search_path = public, auth as $$
begin
  perform public.mc_tracer(lower(tg_op), tg_table_name);
  return null;
end $$;

create or replace function public.mc_maj() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

-- 4. Données financières. Montants en centimes (entiers), jamais en nombres à virgule.
--    « essai » = données d'exemple chargées volontairement, effaçables d'un coup.
--    « source » = provenance de chaque information (explicabilité).
create table public.mc_flux (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  jour        date not null,
  sens        text not null check (sens in ('entree', 'sortie')),
  montant     bigint not null check (montant > 0 and montant < 100000000000),
  categorie   text not null default 'autre' check (char_length(categorie) <= 40),
  libelle     text not null default '' check (char_length(libelle) <= 120),
  statut      text not null default 'reel' check (statut in ('reel', 'estime', 'prevu')),
  source      text not null default 'manuel' check (source in ('manuel', 'conversation', 'import', 'estimation_mes_heures', 'exemple')),
  recurrent_id uuid,
  essai       boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.mc_recurrents (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  libelle     text not null check (char_length(libelle) between 1 and 120),
  type        text not null check (type in ('revenu', 'charge', 'abonnement')),
  montant     bigint not null check (montant > 0 and montant < 100000000000),
  frequence   text not null default 'mensuel' check (frequence in ('hebdomadaire', 'mensuel', 'trimestriel', 'annuel')),
  jour        int check (jour between 1 and 31),
  prochaine   date,
  categorie   text not null default 'autre' check (char_length(categorie) <= 40),
  regulier    boolean not null default true,
  utilite     text not null default 'inconnue' check (utilite in ('inconnue', 'utile', 'a_verifier', 'inutile')),
  actif       boolean not null default true,
  source      text not null default 'manuel' check (source in ('manuel', 'conversation', 'import', 'estimation_mes_heures', 'exemple')),
  essai       boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.mc_dettes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  libelle     text not null check (char_length(libelle) between 1 and 120),
  organisme   text not null default '' check (char_length(organisme) <= 80),
  capital     bigint not null check (capital >= 0 and capital < 100000000000),
  taux        numeric(6, 3) check (taux >= 0 and taux < 100),
  mensualite  bigint check (mensualite > 0 and mensualite < 100000000000),
  prochaine   date,
  source      text not null default 'manuel' check (source in ('manuel', 'conversation', 'import', 'exemple')),
  essai       boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.mc_objectifs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  libelle     text not null check (char_length(libelle) between 1 and 120),
  type        text not null default 'projet' check (type in ('precaution', 'projet', 'epargne')),
  cible       bigint not null check (cible > 0 and cible < 100000000000),
  deja        bigint not null default 0 check (deja >= 0 and deja < 100000000000),
  echeance    date,
  source      text not null default 'manuel' check (source in ('manuel', 'conversation', 'exemple')),
  essai       boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.mc_budgets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  mois        date not null check (extract(day from mois) = 1),
  categorie   text not null check (char_length(categorie) between 1 and 40),
  plafond     bigint not null check (plafond >= 0 and plafond < 100000000000),
  methode     text not null default 'enveloppes' check (methode in ('enveloppes', '50-30-20', 'base-zero')),
  essai       boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, mois, categorie)
);

create table public.mc_economies (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  libelle     text not null check (char_length(libelle) between 1 and 160),
  montant_mensuel bigint not null check (montant_mensuel >= 0 and montant_mensuel < 100000000000),
  statut      text not null default 'potentielle' check (statut in ('potentielle', 'acceptee', 'realisee', 'refusee')),
  origine     text not null default '' check (char_length(origine) <= 60),
  recurrent_id uuid,
  constatee_le date,
  essai       boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (statut <> 'realisee' or constatee_le is not null)
);

-- Mémoire financière : faits confirmés (situation, préférences, décisions). Pas de conversation brute.
create table public.mc_memoire (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  cle         text not null check (cle ~ '^[a-z0-9_.]{1,60}$'),
  valeur      jsonb not null check (pg_column_size(valeur) <= 4000),
  source      text not null default 'conversation' check (source in ('manuel', 'conversation', 'import', 'exemple')),
  essai       boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, cle)
);

create table public.mc_recommandations (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  code        text not null check (char_length(code) <= 60),
  texte       text not null check (char_length(texte) <= 600),
  statut      text not null default 'proposee' check (statut in ('proposee', 'acceptee', 'refusee', 'faite')),
  essai       boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Droits premium : PRÉPARÉ pour plus tard, NON utilisé par mc_acces() pendant la bêta. Aucun paiement.
create table public.mc_droits (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  offre       text not null check (offre in ('beta', 'mensuel', 'annuel', 'essai')),
  statut      text not null check (statut in ('actif', 'expire', 'annule')),
  debut       date not null default current_date,
  fin         date,
  created_at  timestamptz not null default now()
);

-- 5. Droits : rien pour anon ; authenticated passe par la RLS ; écriture du journal seulement par le serveur.
revoke all on public.mc_config, public.mc_journal, public.mc_flux, public.mc_recurrents, public.mc_dettes,
  public.mc_objectifs, public.mc_budgets, public.mc_economies, public.mc_memoire, public.mc_recommandations,
  public.mc_droits from anon, authenticated, public;

do $$
declare t text;
begin
  foreach t in array array['mc_flux', 'mc_recurrents', 'mc_dettes', 'mc_objectifs', 'mc_budgets', 'mc_economies',
                           'mc_memoire', 'mc_recommandations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format($p$create policy "mc : proprietaire avec acces" on public.%I for all to authenticated
                      using (user_id = auth.uid() and public.mc_acces())
                      with check (user_id = auth.uid() and public.mc_acces())$p$, t);
    execute format('create trigger mc_trace after insert or update or delete on public.%I for each statement execute function public.mc_trace_ecriture()', t);
    execute format('create trigger mc_maj before update on public.%I for each row execute function public.mc_maj()', t);
    execute format('create index %I on public.%I (user_id)', t || '_user', t);
  end loop;
end $$;

alter table public.mc_config enable row level security;
alter table public.mc_journal enable row level security;
alter table public.mc_droits enable row level security;
-- Aucune politique sur ces trois tables : lecture et écriture uniquement par les fonctions ci-dessous.

-- 6. Fonctions appelables par l'application.
-- État d'accès de la personne connectée (ne révèle rien sur les autres comptes).
create or replace function public.mc_etat() returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare a boolean := public.mc_acces();
begin
  if a then perform public.mc_tracer('ouverture', null); end if;
  return jsonb_build_object(
    'acces', a,
    'actif', coalesce((select actif from public.mc_config where id = 1), false),
    'administrateur', public.mc_admin_mfa(),
    'aal', coalesce(auth.jwt() ->> 'aal', 'aal1'));
end $$;

-- Interrupteur immédiat (administrateur avec double authentification seulement). Tracé aussi dans admin_log.
create or replace function public.mc_activer(p_actif boolean) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.mc_admin_mfa() then raise exception 'ACCES_REFUSE'; end if;
  update public.mc_config set actif = p_actif, updated_at = now(), updated_by = auth.uid() where id = 1;
  perform public.mc_tracer(case when p_actif then 'activation' else 'desactivation' end, 'mc_config');
  perform public._log('money_coach_' || case when p_actif then 'activation' else 'desactivation' end, '{}'::jsonb);
  return public.mc_etat();
end $$;

-- Accès aux données (RGPD) : copie de SES données, même module éteint.
create or replace function public.mc_exporter() returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare u uuid := auth.uid();
begin
  if u is null or not public.mc_session_sure() then raise exception 'ACCES_REFUSE'; end if;
  perform public.mc_tracer('export', null);
  return jsonb_build_object(
    'flux', (select coalesce(jsonb_agg(to_jsonb(x) - 'user_id'), '[]') from public.mc_flux x where user_id = u),
    'recurrents', (select coalesce(jsonb_agg(to_jsonb(x) - 'user_id'), '[]') from public.mc_recurrents x where user_id = u),
    'dettes', (select coalesce(jsonb_agg(to_jsonb(x) - 'user_id'), '[]') from public.mc_dettes x where user_id = u),
    'objectifs', (select coalesce(jsonb_agg(to_jsonb(x) - 'user_id'), '[]') from public.mc_objectifs x where user_id = u),
    'budgets', (select coalesce(jsonb_agg(to_jsonb(x) - 'user_id'), '[]') from public.mc_budgets x where user_id = u),
    'economies', (select coalesce(jsonb_agg(to_jsonb(x) - 'user_id'), '[]') from public.mc_economies x where user_id = u),
    'memoire', (select coalesce(jsonb_agg(to_jsonb(x) - 'user_id'), '[]') from public.mc_memoire x where user_id = u),
    'recommandations', (select coalesce(jsonb_agg(to_jsonb(x) - 'user_id'), '[]') from public.mc_recommandations x where user_id = u));
end $$;

-- Effacement de SES données : tout (confirmation « EFFACER ») ou seulement l'exemple. Même module éteint.
create or replace function public.mc_effacer(p_confirmation text, p_seulement_exemple boolean default false) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare u uuid := auth.uid(); n int := 0; c int; t text;
begin
  if u is null or not public.mc_session_sure() then raise exception 'ACCES_REFUSE'; end if;
  if not p_seulement_exemple and p_confirmation is distinct from 'EFFACER' then raise exception 'CONFIRMATION'; end if;
  foreach t in array array['mc_flux', 'mc_recurrents', 'mc_dettes', 'mc_objectifs', 'mc_budgets', 'mc_economies',
                           'mc_memoire', 'mc_recommandations'] loop
    execute format('delete from public.%I where user_id = $1 and ($2 = false or essai)', t) using u, p_seulement_exemple;
    get diagnostics c = row_count; n := n + c;
  end loop;
  perform public.mc_tracer(case when p_seulement_exemple then 'effacement_exemple' else 'effacement_total' end, null);
  return jsonb_build_object('lignes_effacees', n);
end $$;

-- Journal des accès, pour l'administrateur (aucune donnée financière dedans).
create or replace function public.mc_journal_lire(p_limite int default 50) returns setof public.mc_journal
language sql stable security definer set search_path = public, auth as $$
  select * from public.mc_journal where public.mc_admin_mfa() order by at desc limit least(greatest(p_limite, 1), 200);
$$;

revoke all on function public.mc_admin_mfa(), public.mc_session_sure(), public.mc_acces(), public.mc_tracer(text, text), public.mc_trace_ecriture(),
  public.mc_maj(), public.mc_etat(), public.mc_activer(boolean), public.mc_exporter(), public.mc_effacer(text, boolean),
  public.mc_journal_lire(int) from public, anon, authenticated;
grant execute on function public.mc_acces(), public.mc_etat(), public.mc_activer(boolean), public.mc_exporter(),
  public.mc_effacer(text, boolean), public.mc_journal_lire(int) to authenticated;

commit;
