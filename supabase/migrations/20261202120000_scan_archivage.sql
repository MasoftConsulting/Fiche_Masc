-- MA SOFT CONSULTING — Fiche scannée + archivage
-- À exécuter dans Supabase > SQL Editor. Idempotent : on peut le rejouer.

-- ===========================================================================
-- Fiche scannée
-- ===========================================================================
-- Le fichier lui-même vit dans le bucket Storage privé `scans` ; la fiche ne
-- garde que son chemin et quelques métadonnées d'affichage. Dès qu'un scan est
-- associé, la fiche passe au statut 'reussie' : elle n'est plus modifiable ni
-- imprimable (le document papier signé fait foi).

alter table public.fiches_intervention
  add column if not exists scan_chemin    text,
  add column if not exists scan_nom       text,
  add column if not exists scan_type      text,
  add column if not exists scan_taille    integer,
  add column if not exists scan_ajoute_le timestamptz;

-- Statuts possibles : 'brouillon' | 'signee' | 'reussie'
comment on column public.fiches_intervention.statut is
  'brouillon | signee | reussie (scan de la fiche papier associé)';

-- ===========================================================================
-- Archivage (remplace la suppression)
-- ===========================================================================
-- Une fiche n'est jamais supprimée : elle est archivée, sort du registre
-- principal et reste consultable dans l'onglet « Archivées ».

alter table public.fiches_intervention
  add column if not exists archivee    boolean not null default false,
  add column if not exists archivee_le timestamptz;

create index if not exists fiches_intervention_archivee_idx
  on public.fiches_intervention (archivee, created_at desc);

-- ===========================================================================
-- Bucket Storage privé pour les scans
-- ===========================================================================
-- Privé : aucun accès public. L'application génère des URL signées courtes
-- côté serveur (clé service_role) après avoir vérifié les droits.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'scans',
  'scans',
  false,
  4194304, -- 4 Mo
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;
