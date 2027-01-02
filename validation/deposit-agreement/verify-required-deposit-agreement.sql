-- Rehearsal only, after the standard required-deposit atomic checkout fixture.
do $proof$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 c constant uuid:='a7300000-0000-4000-9000-000000000051';
 own constant uuid:='a7300000-0000-4000-8000-000000000002';
 other constant uuid:='a7300000-0000-4000-8000-000000000003';
 crate constant uuid:='a7300000-0000-4000-9000-000000000031';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 req constant uuid:='a7300000-0000-4000-9000-000000001101';
 req_set constant uuid:='a7300000-0000-4000-9000-000000001102';
 refund_req constant uuid:='a7300000-0000-4000-9000-000000001103';
 tiny_req constant uuid:='a7300000-0000-4000-9000-000000001110';
 set_refund_req constant uuid:='a7300000-0000-4000-9000-000000001104';
 agreement constant jsonb:='{"pricing":"custom","refundPolicy":"per-piece","customAmount":5001}';
 other_agreement constant jsonb:='{"pricing":"custom","refundPolicy":"complete-set","customAmount":5001}';
 stock integer; before_sales bigint; before_deposits bigint; items jsonb; reply jsonb; rec private.sale_deposit_liabilities%rowtype; old_terms jsonb; recovered jsonb; rev bigint; set_rec private.sale_deposit_liabilities%rowtype; tiny_rec private.sale_deposit_liabilities%rowtype; r1 integer; r2 integer; credited bigint;
begin
 perform set_config('request.jwt.claim.sub',own::text,true);
 update private.business_sales_gate set enabled=true where singleton;
 rev:=(private.save_owner_depot_deposit_terms(d,4,500,jsonb_build_array(jsonb_build_object('crateTypeId',crate,'completeAmount',12500,'crateOnlyAmount',2500)))->>'revision')::bigint;
 old_terms:=private.owner_depot_deposit_terms(d);
 select total_bottles into strict stock from public.stock where business_id=d and product_id=product;
 select count(*) into before_sales from public.sales where business_id=d;
 select count(*) into before_deposits from private.sale_deposit_liabilities where business_id=d;
 items:=jsonb_build_array(jsonb_build_object('productId',product,'quantity',jsonb_build_object('crates',1,'fraction',0,'bottles',0),
  'expected',jsonb_build_object('full',8000,'half',4000,'quarter',2000,'bottle',500,'size',20,'crate',crate,
    'returnable',true,'bottleType','A return bottle','stock',stock),'cratesTaken',1,'returnedCrates',0,'returnedBottles',0));
 begin
  perform public.save_business_sale_with_deposit(d,req,c,current_date,7500,'cash',items,'[]','[]',rev,5000,'transfer',agreement);
  raise exception 'Wrong amount accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.save_business_sale_with_deposit(d,req,c,current_date,7500,'cash',items,'[]','[]',rev,5001,'transfer','{"pricing":"custom","refundPolicy":"per-piece","customAmount":0}');
  raise exception 'Invalid custom rate accepted';
 exception when invalid_parameter_value then null; end;
 if (select count(*) from public.sales where business_id=d)<>before_sales
 or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock
 or (select count(*) from private.sale_deposit_liabilities where business_id=d)<>before_deposits
 then raise exception 'Rejection produced side effects'; end if;
 perform set_config('request.jwt.claim.sub',other::text,true);
 begin
  perform public.save_business_sale_with_deposit(d,req,c,current_date,7500,'cash',items,'[]','[]',rev,5001,'transfer',agreement);
  raise exception 'Another owner saved this sale';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',own::text,true);
 reply:=public.save_business_sale_with_deposit(d,req,c,current_date,7500,'cash',items,'[]','[]',rev,5001,'transfer',agreement);
 select * into strict rec from private.sale_deposit_liabilities where business_id=d and request_id=req;
 if rec.amount<>5001 or rec.agreement is distinct from agreement or jsonb_array_length(rec.components)<>2
 or not rec.components @> '[{"kind":"bare-crate","quantity":1,"unitAmount":2500,"customAmount":1000},{"kind":"loose-bottle","quantity":20,"unitAmount":500,"customAmount":4001}]'
 or public.save_business_sale_with_deposit(d,req,c,current_date,7500,'cash',items,'[]','[]',rev,5001,'transfer',agreement) is distinct from reply
 or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock-20
 then raise exception 'Original agreement, exact receipt or retry mismatch: %',reply; end if;
 -- Same monetary amount but different contract must NOT replay.
 begin
  perform public.save_business_sale_with_deposit(d,req,c,current_date,7500,'cash',items,'[]','[]',rev,5001,'transfer',other_agreement);
  raise exception 'Changed agreement was accepted';
 exception when invalid_parameter_value or serialization_failure then null; end;
 begin
  perform public.save_business_sale_with_deposit(d,req,c,current_date,7500,'cash',items,'[]','[]',rev,5001,'transfer');
  raise exception 'Legacy retry hid a custom agreement';
 exception when invalid_parameter_value or serialization_failure then null; end;
 if (select count(*) from public.sales where business_id=d)<>before_sales+1
 or (select count(*) from private.sale_deposit_liabilities where business_id=d)<>before_deposits+1
 or exists(select from private.deposit_checkout_attempts) then raise exception 'Duplicate sale or attempt leak'; end if;

 update private.business_crate_count_gate set enabled=true;
 update private.business_bottle_count_gate set enabled=true;
 if private.accept_exact_deposit_return(d,rec.sale_id,refund_req,product,'loose-bottle',3,null,0,'A return bottle',3)<>600
 or private.accept_exact_deposit_return(d,rec.sale_id,refund_req,product,'loose-bottle',3,null,0,'A return bottle',3)<>600
 or (select sum(amount) from private.deposit_return_credits where business_id=d and sale_id=rec.sale_id)<>600
 then raise exception 'Actual saved piece agreement did not credit the original three bottles once'; end if;
 items:=jsonb_set(items,'{0,expected,stock}',to_jsonb(stock-20));
 perform public.save_business_sale_with_deposit(d,req_set,c,current_date,7500,'cash',items,'[]','[]',rev,5001,'transfer',other_agreement);
 select * into strict set_rec from private.sale_deposit_liabilities where business_id=d and request_id=req_set;
 if set_rec.amount<>5001 or set_rec.agreement is distinct from other_agreement or jsonb_array_length(set_rec.components)<>1
 or not set_rec.components @> '[{"kind":"complete-set","quantity":1,"unitAmount":12500,"customAmount":5001}]'
 then raise exception 'Complete-set agreement not recorded'; end if;
 if private.accept_exact_deposit_return(d,set_rec.sale_id,set_refund_req,product,'complete-set',0,null,0,'A return bottle',3)<>0
 or exists(select from private.deposit_return_credits where business_id=d and sale_id=set_rec.sale_id)
 then raise exception 'Full-set agreement should hold credit until complete'; end if;
 r1:=private.accept_exact_deposit_return(d,rec.sale_id,gen_random_uuid(),product,'bare-crate',1,crate,1,null,0);
 r2:=private.accept_exact_deposit_return(d,rec.sale_id,gen_random_uuid(),product,'loose-bottle',17,null,0,'A return bottle',17);
 select sum(amount) into credited from private.deposit_return_credits where business_id=d and sale_id=rec.sale_id;
 if r1<>1000 or r2<>3401 or credited<>5001
 then raise exception 'Arbitrary custom amount did not conserve every naira: %, %, %',r1,r2,credited; end if;
 if private.accept_exact_deposit_return(d,set_rec.sale_id,gen_random_uuid(),product,'complete-set',0,crate,1,'A return bottle',17)<>5001
 then raise exception 'Completed set did not release the exact single custom amount'; end if;
 items:=jsonb_set(items,'{0,expected,stock}',to_jsonb(stock-40));
 perform public.save_business_sale_with_deposit(d,tiny_req,c,current_date,7500,'cash',items,'[]','[]',rev,1,'transfer',jsonb_set(agreement,'{customAmount}','1'));
 select * into strict tiny_rec from private.sale_deposit_liabilities where business_id=d and request_id=tiny_req;
 if private.accept_exact_deposit_return(d,tiny_rec.sale_id,gen_random_uuid(),product,'bare-crate',1,crate,1,null,0)<>0
 or private.accept_exact_deposit_return(d,tiny_rec.sale_id,gen_random_uuid(),product,'loose-bottle',3,null,0,'A return bottle',3)<>0
 or exists(select from private.deposit_return_credits where business_id=d and sale_id=tiny_rec.sale_id)
 then raise exception 'Zero credit physical returns must be recorded without cash payout'; end if;
 r1:=private.accept_exact_deposit_return(d,tiny_rec.sale_id,gen_random_uuid(),product,'loose-bottle',17,null,0,'A return bottle',17);
 select sum(amount) into credited from private.deposit_return_credits where business_id=d and sale_id=tiny_rec.sale_id;
 if r1<>1 or credited<>1 then raise exception 'Final custom rounding remainder missing: %, %',r1,credited; end if;
 if private.owner_depot_deposit_terms(d) is distinct from old_terms then raise exception 'Custom sale changed saved depot terms'; end if;
 update private.business_sales_gate set enabled=false where singleton;
 recovered:=public.check_business_deposit_sale_request(d,req,false);
 if not recovered @> jsonb_build_object('status','saved','deposit',jsonb_build_object('amount',5001,'method','transfer','agreement',agreement))
 then raise exception 'Original deposit agreement missing from paused recovery'; end if;
 perform set_config('request.jwt.claim.sub',other::text,true);
 begin
  perform public.check_business_deposit_sale_request(d,req,false);
  raise exception 'Another owner recovered the agreement';
 exception when insufficient_privilege then null; end;

end $proof$;
