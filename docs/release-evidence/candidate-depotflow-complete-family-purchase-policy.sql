-- Candidate for disposable rehearsal only. No production release or inventory mutation.
-- The purchased pack and source of full empty sets are independent. A family
-- exchange does not create or imply physical compatibility for individual bottles.
begin;
set local lock_timeout='2s';
set local statement_timeout='20s';

create function private.depotflow_complete_family_purchase_policy(p_catalogue_id uuid)
returns table(family text, incoming_pack_units integer)
language sql stable
set search_path = ''
as $policy$
  select v.family, p.units
  from (values
    ('Amstel', 'NB', 24),
    ('Fayrouz', 'NB', 20),
    ('Goldberg Black', 'NB', 20),
    ('Maltina', 'NB', 20),
    ('Medium Legend', 'NB', 20),
    ('Small Turbo', 'NB', 20),
    ('Tiger', 'NB', 20)
  ) as v(name, family, units)
  join public.product_catalogue c on c.id = p_catalogue_id
    and c.name = v.name and c.manufacturer = v.family
  join private.depot_opening_count_packs p on p.catalogue_id = c.id
    and p.kind = 'crate' and p.units = v.units
  -- Do not silently override an exact crate mapping if one is later published.
  join private.depot_opening_count_options() o on o.catalogue_id = p.catalogue_id
    and o.count_pack_kind = 'crate' and o.pockets = p.units
    and o.version is null and o.crate_code is null
$policy$;
revoke all on function private.depotflow_complete_family_purchase_policy(uuid)
  from public, anon, authenticated, service_role;

commit;
