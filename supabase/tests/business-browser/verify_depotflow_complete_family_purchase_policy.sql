-- Must run in a disposable database. Does not enable a writer.
begin;
do $tests$
declare
  n integer;
  tiger uuid;
  amstel uuid;
  before_movements bigint;
  before_products bigint;
begin
  select c.id into strict tiger from public.product_catalogue c
    where c.name = 'Tiger' and c.manufacturer = 'NB';
  select c.id into strict amstel from public.product_catalogue c
    where c.name = 'Amstel' and c.manufacturer = 'NB';
  select count(*) into before_movements from public.stock_movements;
  select count(*) into before_products from public.products;
  select count(*) into n from public.product_catalogue c
    cross join lateral private.depotflow_complete_family_purchase_policy(c.id) p
    where p.family = 'NB';
  if n <> 7 then raise exception 'Expected seven exact approved NB products, got %', n; end if;
  if not exists(select 1 from private.depotflow_complete_family_purchase_policy(tiger) p
    where p.family = 'NB' and p.incoming_pack_units = 20)
    or not exists(select 1 from private.depotflow_complete_family_purchase_policy(amstel) p
    where p.family = 'NB' and p.incoming_pack_units = 24) then
    raise exception 'Incoming pack size was inferred from the family instead of the exact SKU';
  end if;
  if exists(select 1 from public.product_catalogue c
    cross join lateral private.depotflow_complete_family_purchase_policy(c.id) p
    where c.name in ('Medium Heineken', 'Medium Stout', 'Guinness Smooth', 'Amstel Can',
      'Maltina Can', 'Maltina PET 25cl', 'Goldberg', '4th Street', 'Chamdor'))
    or exists(select 1 from private.depotflow_complete_family_purchase_policy(null)) then
    raise exception 'A variant, unrelated product or disputed pack entered this policy';
  end if;
  update private.depot_opening_count_packs set units = 21 where catalogue_id = tiger;
  if exists(select 1 from private.depotflow_complete_family_purchase_policy(tiger)) then
    raise exception 'Policy did not fail closed on an unexpected change in pack size';
  end if;
  if pg_catalog.has_function_privilege('anon', 'private.depotflow_complete_family_purchase_policy(uuid)', 'EXECUTE')
    or pg_catalog.has_function_privilege('authenticated', 'private.depotflow_complete_family_purchase_policy(uuid)', 'EXECUTE')
    or pg_catalog.has_function_privilege('service_role', 'private.depotflow_complete_family_purchase_policy(uuid)', 'EXECUTE')
    or before_movements <> (select count(*) from public.stock_movements)
    or before_products <> (select count(*) from public.products) then
    raise exception 'Private policy exposed or stock mutated';
  end if;
end $tests$;
rollback;
