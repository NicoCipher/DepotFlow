-- Read-only review in a repeatable snapshot. Replace __DEPOT_UUID__ with
-- exactly one depot. This is an audit, not an activation or a physical count.
-- This baseline version does not assume the bare-crate transfer draft is installed.
begin isolation level repeatable read read only;
with target(id) as (values ('__DEPOT_UUID__'::uuid)),
 depot as (
  select b.id,b.status from private.businesses b join target t on b.id=t.id
  where b.legacy_singleton is null
 ),
 drink_receipt as (
  select s.business_id,s.receipt from private.owner_starting_stock_receipts s join depot d on d.id=s.business_id
 ),
 empty_receipt as (
  select e.business_id,e.receipt from private.owner_opening_return_receipts e join depot d on d.id=e.business_id
 ),
 posted_drinks as (
  select x->>'productId' as product,x->>'total' as quantity,x->>'pack' as pack,x->>'selling' as selling
  from drink_receipt r cross join lateral jsonb_array_elements(r.receipt->'posted') x
 ),
 drink_ledger as (
  select s.product_id::text as product,s.total_bottles::text as quantity,p.bottles_per_crate::text as pack,
   p.full_crate_price::text as selling,p.is_active
  from public.stock s join depot d on d.id=s.business_id
  join public.products p on p.business_id=s.business_id and p.id=s.product_id
 ),
 drink_diff as (
  select count(*) filter (where p.quantity is distinct from a.quantity and (p.product is not null or a.quantity<>'0')) as quantity_mismatches,
   count(*) filter (where p.product is not null and (p.pack is distinct from a.pack or a.is_active is distinct from true)) as pack_or_active_mismatches,
   count(*) filter (where p.product is not null and p.selling is distinct from a.selling) as crate_price_changes
  from posted_drinks p full join drink_ledger a using(product)
 ),
 posted_exact as (
  select x->>'kind' as kind,x->>'resource' as resource,(x->>'quantity')::bigint as quantity
  from empty_receipt e cross join lateral jsonb_array_elements(e.receipt->'items') x
  where x->>'disposition'='exact'
 ),
 empty_ledger as (
  select 'crate' as kind,s.crate_type_id::text as resource,s.quantity::bigint as quantity
  from public.empty_crate_stock s join depot d on d.id=s.business_id
  union all
  select 'bottle',s.bottle_type,s.quantity::bigint
  from public.empty_bottle_stock s join depot d on d.id=s.business_id
 ),
 empty_diff as (
  select count(*) as quantity_mismatches
  from posted_exact p full join empty_ledger a using(kind,resource)
  where coalesce(p.quantity,0) is distinct from coalesce(a.quantity,0)
 ),
 held as (
  select r.disposition,r.brewery,r.source_key,r.observed_quantity
  from private.owner_opening_return_reserve r join depot d on d.id=r.business_id
 ),
 held_receipt as (
  select x->>'disposition' as disposition,x->>'brewery' as brewery,x->>'key' as source_key,
   (x->>'quantity')::integer as observed_quantity
  from empty_receipt e cross join lateral jsonb_array_elements(e.receipt->'items') x
  where x->>'disposition' in ('unlinked','brewery_pool')
 ),
 missing_held as (
  (select * from held_receipt except select * from held)
  union all
  (select * from held except select * from held_receipt)
 ),
 duplicates as (
  select (select count(*) from (select product from posted_drinks group by product having count(*)>1) q)
   + (select count(*) from (select kind,resource from posted_exact group by kind,resource having count(*)>1) q) as identities
 )
select
 (select status from depot) as depot_status,
 exists(select 1 from drink_receipt r where r.receipt->>'state'='posted') as drinks_posted,
 exists(select 1 from empty_receipt r where r.receipt->>'state'='posted') as empties_posted,
 (select count(*) from posted_drinks) as posted_drink_rows,
 (select coalesce(jsonb_array_length(receipt->'deferredCheckedZero'),0) from drink_receipt) as checked_zero_rows,
 (select quantity_mismatches from drink_diff) as drink_quantity_differences,
 (select pack_or_active_mismatches from drink_diff) as pack_or_active_differences,
 (select crate_price_changes from drink_diff) as crate_price_differences,
 (select quantity_mismatches from empty_diff) as exact_empty_differences,
 (select count(*) from missing_held) as held_receipt_differences,
 (select identities from duplicates) as repeated_posted_identities,
 (select count(*) from held where disposition='unlinked') as unlinked_lines,
 (select count(*) from held where disposition='brewery_pool') as brewery_pool_lines,
 (select count(*) from private.business_opening_owner_reviews r join depot d on d.id=r.business_id) as saved_owner_reviews,
 (select count(*) from public.sales s join depot d on d.id=s.business_id) as saved_sales,
 (select enabled from private.business_sales_gate where singleton) as broad_sales,
 (select enabled from private.business_customer_payment_gate where singleton) as broad_customer_payments;
rollback;
