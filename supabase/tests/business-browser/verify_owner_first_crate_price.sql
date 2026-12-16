-- Disposable test after stock receiving and owner pricing setup.
begin;
select set_config('test.first_price_owner',(select user_id::text from private.business_memberships
 where business_id='a7300000-0000-4000-9000-000000000001' and member_kind='owner' and status='active'),true);
select set_config('test.first_price_other',(select user_id::text from private.business_memberships
 where business_id='a7300000-0000-4000-9000-000000000002' and member_kind='owner' and status='active'),true);
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.first_price_owner'),true);
do $proof$
declare
 depot constant uuid:='a7300000-0000-4000-9000-000000000001';
 sku constant uuid:='8c0fed6f-0241-4f32-b8fa-a35b16da2e69';
 p uuid;
 before_stock integer;
 receipts jsonb;
 saved jsonb;
 pending integer;
begin
 select id into strict p from public.products where business_id=depot and catalogue_product_id=sku and purchase_only and not is_active;
 select total_bottles into strict before_stock from public.stock where business_id=depot and product_id=p;
 if before_stock<>40 then raise exception 'Expected the saved Medium purchase'; end if;
 receipts:=public.stock_delivery_overview(depot)->'recent';
 pending:=public.owner_depot_first_crate_price_count(depot);
 if pending<>1 or not public.owner_depot_crate_selling_prices(depot) @> jsonb_build_array(
  jsonb_build_object('id',p,'price',0,'needsFirstPrice',true)) then
  raise exception 'Home and selling prices do not agree on pending Medium Heineken';
 end if;
 perform set_config('request.jwt.claim.sub',current_setting('test.first_price_other'),true);
 begin
  perform public.owner_depot_first_crate_price_count(depot);
  raise exception 'A different owner read first-price status';
 exception when insufficient_privilege then null; end;
 begin
  perform public.save_depot_crate_selling_price(depot,p,0,null,19000);
  raise exception 'A different owner set the selling price';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.first_price_owner'),true);
 saved:=public.save_depot_crate_selling_price(depot,p,0,null,19000);
 if saved->>'price'<>'19000' or public.owner_depot_first_crate_price_count(depot)<>pending-1
   or not exists(select 1 from public.products where id=p and business_id=depot and is_active
     and not purchase_only and full_crate_price=19000 and bottle_price is null)
   or (select total_bottles from public.stock where business_id=depot and product_id=p) is distinct from before_stock
   or public.stock_delivery_overview(depot)->'recent' is distinct from receipts then
   raise exception 'First price did not clear attention safely or changed stock/receipts';
 end if;
 begin
  perform public.save_depot_crate_selling_price(depot,p,0,null,19500);
  raise exception 'A stale editor changed the now active drink';
 exception when serialization_failure then null; end;
end
$proof$;
rollback;
