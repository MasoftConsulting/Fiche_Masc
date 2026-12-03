-- MA SOFT CONSULTING — Fiches d'intervention
-- Déplacement des tables de l'application du schéma `public` vers `ficheinter`.
--
-- Le projet Supabase héberge plusieurs applications : chacune a son schéma
-- (`stock` pour MASC Stock, `ficheinter` ici). `print_points` et `settings`
-- appartiennent à une autre application : elles RESTENT dans `public`.
--
-- Tout se fait dans une transaction : en cas d'erreur, rien n'est modifié.
-- `alter table … set schema` déplace la table avec ses données, index,
-- contraintes, clés étrangères, déclencheurs et RLS. Les UUID ne changent pas.
--
-- APRÈS exécution : ajouter `ficheinter` dans Supabase > Settings > API >
-- Exposed schemas, puis déployer le code qui lit ce schéma.

begin;

-- ===========================================================================
-- Schéma et droits (même modèle que `stock` : service_role uniquement)
-- ===========================================================================

create schema if not exists ficheinter;

grant usage on schema ficheinter to service_role;

alter default privileges in schema ficheinter grant all on tables to service_role;
alter default privileges in schema ficheinter grant all on sequences to service_role;
alter default privileges in schema ficheinter grant execute on functions to service_role;

-- ===========================================================================
-- Déplacement des tables
-- ===========================================================================

alter table if exists public.techniciens         set schema ficheinter;
alter table if exists public.clients             set schema ficheinter;
alter table if exists public.contacts            set schema ficheinter;
alter table if exists public.equipements         set schema ficheinter;
alter table if exists public.fiches_intervention set schema ficheinter;
alter table if exists public.journal             set schema ficheinter;
alter table if exists public.codes_mfa           set schema ficheinter;

-- ===========================================================================
-- Fonctions
-- ===========================================================================

-- `public.touch_updated_at` est aussi utilisée par les tables de l'autre
-- application (print_points, settings) : on la laisse en place et on crée une
-- copie propre au schéma, vers laquelle on rebranche nos déclencheurs.
create or replace function ficheinter.touch_updated_at()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists techniciens_touch on ficheinter.techniciens;
create trigger techniciens_touch
  before update on ficheinter.techniciens
  for each row execute function ficheinter.touch_updated_at();

drop trigger if exists clients_touch on ficheinter.clients;
create trigger clients_touch
  before update on ficheinter.clients
  for each row execute function ficheinter.touch_updated_at();

drop trigger if exists contacts_touch on ficheinter.contacts;
create trigger contacts_touch
  before update on ficheinter.contacts
  for each row execute function ficheinter.touch_updated_at();

drop trigger if exists equipements_touch on ficheinter.equipements;
create trigger equipements_touch
  before update on ficheinter.equipements
  for each row execute function ficheinter.touch_updated_at();

drop trigger if exists fiches_intervention_touch on ficheinter.fiches_intervention;
create trigger fiches_intervention_touch
  before update on ficheinter.fiches_intervention
  for each row execute function ficheinter.touch_updated_at();

-- Numérotation FI-AAAA-NNN : le corps référence la table par son schéma, on
-- la recrée donc dans `ficheinter` et on retire l'ancienne.
create or replace function ficheinter.prochain_numero_fiche(annee int)
returns text language plpgsql
set search_path = ''
as $$
declare
  prefixe text := 'FI-' || annee::text || '-';
  suivant int;
begin
  select coalesce(max(substring(numero from '\d+$')::int), 0) + 1
    into suivant
    from ficheinter.fiches_intervention
   where numero like prefixe || '%';

  return prefixe || lpad(suivant::text, 3, '0');
end;
$$;

drop function if exists public.prochain_numero_fiche(int);

-- ===========================================================================
-- Droits finaux : seule la clé service_role (serveur) accède au schéma
-- ===========================================================================

grant all on all tables in schema ficheinter to service_role;
grant all on all sequences in schema ficheinter to service_role;
grant execute on all functions in schema ficheinter to service_role;

revoke all on all tables in schema ficheinter from anon, authenticated;
revoke execute on all functions in schema ficheinter from public, anon, authenticated;

-- PostgREST recharge son cache de schéma.
notify pgrst, 'reload schema';

commit;
