-- MA SOFT CONSULTING
-- Déplacement des dernières tables de `public` (print_points, settings) vers
-- le schéma `ficheinter` : plus aucune table applicative dans `public`.
--
-- Leurs séquences (colonnes id) et leurs policies RLS suivent la table.
-- Leurs déclencheurs sont rebranchés sur ficheinter.touch_updated_at.
-- La fonction public.touch_updated_at reste en place : les tables de MASC
-- Stock (stock.categories, stock.produits) l'utilisent.
--
-- Le schéma n'étant accessible qu'à service_role, ces tables ne sont plus
-- lisibles avec la clé anon : leurs policies « lecture publique » ne
-- s'appliquent plus.

begin;

alter table if exists public.print_points set schema ficheinter;
alter table if exists public.settings     set schema ficheinter;

drop trigger if exists print_points_touch_updated_at on ficheinter.print_points;
create trigger print_points_touch_updated_at
  before update on ficheinter.print_points
  for each row execute function ficheinter.touch_updated_at();

drop trigger if exists settings_touch_updated_at on ficheinter.settings;
create trigger settings_touch_updated_at
  before update on ficheinter.settings
  for each row execute function ficheinter.touch_updated_at();

grant all on all tables in schema ficheinter to service_role;
grant all on all sequences in schema ficheinter to service_role;
revoke all on all tables in schema ficheinter from anon, authenticated;
revoke all on all sequences in schema ficheinter from anon, authenticated;

notify pgrst, 'reload schema';

commit;
