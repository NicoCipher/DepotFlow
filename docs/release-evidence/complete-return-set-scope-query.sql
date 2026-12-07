-- Read-only projection for one explicitly presented, complete cross-size set.
-- Private server use after membership verification. Bind parameters; not an RPC,
-- migration, ledger writer or permission to sell. Zero rows means unavailable.
-- swap_input bound fields: business_id uuid, version integer, owed_product_id uuid,
-- offered_catalogue_id uuid, received_crate_type_id uuid, bottles uuid[].
-- Use exactly one row per independently observed physical set, never arrays
-- assembled from pooled stock. Use under the sale lock when wired. This query
-- deliberately does not choose a local text stock key for returned bottles.
-- On the deployed catalogue: a full Radler set resolves 20 received / 12 settled
-- for Goldberg; partial, incompatible, null bottle, wrong crate/depot and stale
-- version cases each resolve no rows. No live stock was written by that check.
with newest as (
  select version from private.crate_reference_releases
  where published_at <= statement_timestamp()
  order by version desc limit 1
), verified as (
  select n.version, p.id as owed_product_id, pc.id as owed_crate_type_id,
         p.bottle_type as owed_bottle_type, wanted_type.pockets as settled_bottles,
         ic.id as received_crate_type_id, offered_type.pockets as received_bottles,
         offered.catalogue_id as offered_catalogue_id, i.bottles
  from swap_input i
  join newest n on n.version=i.version
  join public.products p on p.business_id=i.business_id and p.id=i.owed_product_id
  join private.depot_drink_reference_links d
    on (d.business_id,d.product_id,d.version,d.catalogue_id)=(p.business_id,p.id,n.version,p.catalogue_product_id)
  join private.crate_reference_drinks wanted on (wanted.version,wanted.catalogue_id)=(n.version,d.catalogue_id)
  join private.crate_reference_types wanted_type on (wanted_type.version,wanted_type.code)=(n.version,wanted.crate_code)
  join private.depot_crate_reference_links pl
    on (pl.business_id,pl.version,pl.crate_code,pl.crate_type_id)=(p.business_id,n.version,wanted.crate_code,p.crate_type_id)
  join public.crate_types pc on (pc.business_id,pc.id)=(pl.business_id,pl.crate_type_id)
  join private.crate_reference_drinks offered on (offered.version,offered.catalogue_id)=(n.version,i.offered_catalogue_id)
  join private.crate_reference_types offered_type on (offered_type.version,offered_type.code)=(n.version,offered.crate_code)
  join private.depot_crate_reference_links il
    on (il.business_id,il.version,il.crate_code,il.crate_type_id)=(p.business_id,n.version,offered.crate_code,i.received_crate_type_id)
  join public.crate_types ic on (ic.business_id,ic.id)=(il.business_id,il.crate_type_id)
  where p.is_active and p.bottles_returnable and nullif(btrim(p.bottle_type),'') is not null
    and array_ndims(i.bottles)=1 and cardinality(i.bottles)=offered_type.pockets
    and wanted_type.pockets > 0 and offered_type.pockets > 0
    and pc.pocket_count=wanted_type.pockets and p.bottles_per_crate=wanted_type.pockets
    and ic.pocket_count=offered_type.pockets and offered_type.pockets<>wanted_type.pockets
    and private.crate_reference_full_exchange(n.version, offered.catalogue_id, wanted.catalogue_id, il.crate_code, i.bottles)
)
select version, owed_product_id, owed_crate_type_id, owed_bottle_type,
       1 as settled_crates, settled_bottles,
       received_crate_type_id, 1 as received_crates, received_bottles,
       offered_catalogue_id,
       (select jsonb_object_agg(catalogue_id,quantity)
        from (select id as catalogue_id,count(*) as quantity from unnest(bottles) b(id) group by id) grouped)
        as received_by_catalogue
from verified;
