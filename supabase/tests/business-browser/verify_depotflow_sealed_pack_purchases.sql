begin;
select set_config('test.sealed_owner',(select user_id::text from private.business_memberships where business_id='a7300000-0000-4000-9000-000000000001' and member_kind='owner' and status='active'),true);
select set_config('test.sealed_other',(select user_id::text from private.business_memberships where business_id='a7300000-0000-4000-9000-000000000002' and member_kind='owner' and status='active'),true);
do $t$
declare d constant uuid:='a7300000-0000-4000-9000-000000000001';
 d2 constant uuid:='a7300000-0000-4000-9000-000000000002';
 c uuid:=(select id from public.product_catalogue where name='Amstel Can');
 pet uuid:=(select id from public.product_catalogue where name='Maltina PET 33cl');
 pick jsonb; r jsonb; replay jsonb; r2 jsonb; repeat jsonb;
 tx uuid:=gen_random_uuid(); line jsonb; pid uuid;
 dt date:=(now() at time zone 'Africa/Lagos')::date;
 before jsonb; after jsonb; cr bigint;
 q integer;
begin
 cr:=(select count(*) from public.crate_types);
 perform set_config('request.jwt.claim.sub',current_setting('test.sealed_owner'),true);
 before:=public.stock_delivery_overview(d)->'returnedCrateStock';
 pick:=public.first_catalogue_purchase_options(d);
 if (select count(*) from jsonb_array_elements(pick) o where o->>'packKind' in ('carton_cans','pack_bottles') and o->>'ready'='true')<>10
  then raise exception 'Not all ten verified packs selectable: %',pick; end if;
 execute 'set local role authenticated';
 r:=public.record_first_catalogue_purchase(d,tx,c,dt,2,14000,24,0);
 replay:=public.record_first_catalogue_purchase(d,tx,c,dt,2,14000,24,0);
 if r is distinct from replay or r->>'total'<>'28000' or r#>>'{lines,0,packKind}'<>'carton_cans'
  or r#>>'{lines,0,returnable}'<>'false' or r#>>'{lines,0,bottlesPerCrate}'<>'24'
  then raise exception 'Wrong receipt or replay: %',r; end if;
 pid:=(r#>>'{lines,0,productId}')::uuid;
 line:=jsonb_build_object('product_id',pid,'crates',1,'cost_per_crate',15000,'expected_stock',48,'expected_empties',0,'bottles_per_crate',24,'crate_type_id',null,'expects_empties',false);
 -- The same regular writer handles repeats. Try invalid attempts before a valid receipt.
 begin
  perform public.record_stock_delivery(d,gen_random_uuid(),dt,jsonb_build_array(line||'{"expected_empties":1}'));
  raise exception 'Sealed receipt accepted empties';
 exception when invalid_parameter_value then null;
 end;
 begin
  perform public.record_first_catalogue_purchase(d,tx,c,dt,3,14000,24,0);
  raise exception 'Changed payload replay was accepted';
 exception when invalid_parameter_value or unique_violation then null;
 end;
 begin
  perform public.record_first_catalogue_purchase(d,gen_random_uuid(),pet,dt,1,5000,24,0);
  raise exception 'Wrong PET pack accepted';
 exception when invalid_parameter_value then null;
 end;
 repeat:=public.record_stock_delivery(d,gen_random_uuid(),dt,jsonb_build_array(line));
 r2:=public.record_first_catalogue_purchase(d,gen_random_uuid(),pet,dt,1,5000,12,0);
 if repeat#>>'{lines,0,packKind}'<>'carton_cans' or r2#>>'{lines,0,packKind}'<>'pack_bottles' or r2->>'total'<>'5000' then
  raise exception 'Repeat or PET receipt lost packaging';
 end if;
 after:=public.stock_delivery_overview(d)->'returnedCrateStock';
 if before is distinct from after then raise exception 'Brewery empties changed'; end if;
 perform set_config('request.jwt.claim.sub',current_setting('test.sealed_other'),true);
 begin
  perform public.record_first_catalogue_purchase(d,gen_random_uuid(),c,dt,1,14000,24,0);
  raise exception 'Another owner received into the wrong depot';
 exception when insufficient_privilege then null;
 end;
 reset role;
 select total_bottles into strict q from public.stock where business_id=d and product_id=pid;
 if q<>72 or cr<>(select count(*) from public.crate_types)
   or (select count(*) from public.stock_movements where business_id=d and product_id=pid and crate_type_id is null)<>2
   or exists(select 1 from public.products where id=pid and (is_active or bottles_returnable or crate_type_id is not null))
   or exists(select 1 from public.products where business_id=d2 and catalogue_product_id in (c,pet))
 then raise exception 'Stock, dedupe, sales activation or physical crate boundary failed'; end if;
end
$t$;
rollback;
