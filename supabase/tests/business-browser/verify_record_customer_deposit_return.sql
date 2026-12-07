-- Write through the real public function against the preceding disposable fixture.
update private.business_sales_gate set enabled=false where singleton;
do $record$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 own constant uuid:='a7300000-0000-4000-8000-000000000002';
 other constant uuid:='a7300000-0000-4000-8000-000000000003';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 sale uuid; request uuid:=gen_random_uuid(); final_request uuid:=gen_random_uuid();
 part jsonb:='[{"kind":"complete-set","crates":0,"bottles":8,"expectedCrates":0,"expectedBottles":12}]';
 finishing jsonb:='[{"kind":"complete-set","crates":0,"bottles":4,"expectedCrates":0,"expectedBottles":4}]';
 result jsonb; stock integer;
begin
 perform set_config('request.jwt.claim.sub',own::text,true);
 select (x->>'saleId')::uuid into strict sale from jsonb_array_elements(public.owner_customer_deposit_returns(d,customer,0,true)->'items') x
  where x->>'unitAmount'='3500';
 select quantity into strict stock from public.empty_bottle_stock where business_id=d and bottle_type='A return bottle';
 result:=public.record_customer_deposit_return(d,customer,sale,product,request,part);
 if result is distinct from '{"cratesStillOwed":0,"bottlesStillOwed":4,"refundDue":0}'::jsonb
  or public.record_customer_deposit_return(d,customer,sale,product,request,part) is distinct from result
  or (select quantity from public.empty_bottle_stock where business_id=d and bottle_type='A return bottle')<>stock+8
  then raise exception 'Partial return or retry incorrect: %',result; end if;
 begin
  perform public.record_customer_deposit_return(d,customer,sale,product,gen_random_uuid(),part);
  raise exception 'An old review was accepted';
 exception when serialization_failure then null; end;
 begin
  perform public.record_customer_deposit_return(d,gen_random_uuid(),sale,product,gen_random_uuid(),finishing);
  raise exception 'A sale for a different customer was accepted';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',other::text,true);
 begin
  perform public.record_customer_deposit_return(d,customer,sale,product,request,part);
  raise exception 'Another owner recovered the return';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',own::text,true);
 result:=public.record_customer_deposit_return(d,customer,sale,product,final_request,finishing);
 if result is distinct from '{"cratesStillOwed":0,"bottlesStillOwed":0,"refundDue":3500}'::jsonb
  or public.record_customer_deposit_return(d,customer,sale,product,final_request,finishing) is distinct from result
  or (select quantity from public.empty_bottle_stock where business_id=d and bottle_type='A return bottle')<>stock+12
  or (select count(*) from private.customer_deposit_return_visits where business_id=d and sale_id=sale)<>2
  then raise exception 'Final return or retry incorrect: %',result; end if;
 if has_function_privilege('anon','public.record_customer_deposit_return(uuid,uuid,uuid,uuid,uuid,jsonb)','execute') then
  raise exception 'Signed-out user can record returns';
 end if;
end $record$;
