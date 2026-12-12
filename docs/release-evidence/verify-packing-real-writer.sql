update private.business_sales_gate set enabled=true where singleton;
update private.business_selection_gate set enabled=true where singleton;
insert into private.packing_bare_crate_stock(business_id,crate_type_id,quantity) values
('89e00000-0000-4000-9000-000000000021','89e00000-0000-4000-9000-000000000031',1);
select set_config('request.jwt.claim.sub','89e00000-0000-4000-8000-000000000002',true);
do $actual$
declare
 b uuid := '89e00000-0000-4000-9000-000000000021';
 c uuid := '89e00000-0000-4000-9000-000000000051';
 p uuid := '89e00000-0000-4000-9000-000000000041';
 t uuid := '89e00000-0000-4000-9000-000000000031';
 r uuid := '89e00000-0000-4000-9000-000000000081';
 r2 uuid := '89e00000-0000-4000-9000-000000000082';
 d date := (pg_catalog.now() at time zone 'Africa/Lagos')::date;
 lines jsonb := '[{"productId":"89e00000-0000-4000-9000-000000000041","quantity":{"crates":0,"fraction":0,"bottles":6},"expected":{"full":8000,"half":4000,"quarter":2000,"bottle":500,"size":20,"crate":"89e00000-0000-4000-9000-000000000031","returnable":true,"bottleType":"A return bottle","stock":40},"returnedCrates":0,"returnedBottles":0}]';
 packing jsonb := jsonb_build_array(jsonb_build_object('crateTypeId',t,'quantity',1));
 initial jsonb;
 replay jsonb;
begin
 initial:=private.save_named_sale_with_no_deposit_packing(b,r,c,d,3000,'cash',lines,'[]','[]',packing);
 replay:=private.save_named_sale_with_no_deposit_packing(b,r,c,d,3000,'cash',lines,'[]','[]',packing);
 if initial is distinct from replay or initial->>'total'<>'3000'
   or (select total_bottles from public.stock where product_id=p)<>34
   or (select quantity from private.packing_bare_crate_stock where business_id=b and crate_type_id=t)<>0
   or (select count(*) from public.sales where business_id=b and request_id=r)<>1
   or (select count(*) from private.packing_crate_loans where business_id=b and sale_id=(initial->>'id')::uuid)<>1
 then raise exception 'actual packing sale/replay mismatch: %',initial; end if;
 lines:=jsonb_set(lines,'{0,expected,stock}','34');
 begin
  perform private.save_named_sale_with_no_deposit_packing(b,r2,c,d,3000,'cash',lines,'[]','[]',packing);
  raise exception 'accepted an unavailable packing crate' using errcode='PT001';
 exception when sqlstate '22023' then
  if sqlerrm not like '%Not enough verified bare crates%' then raise; end if;
 end;
 if exists(select 1 from public.sales where business_id=b and request_id=r2)
   or (select total_bottles from public.stock where product_id=p)<>34
   or (select count(*) from public.stock_movements where business_id=b and movement_type='sale')<>1
 then raise exception 'rejected packing request changed actual drink stock'; end if;
end;
$actual$;
rollback;
