begin;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 ret constant uuid:='a7300000-0000-4000-9000-000000000591';
 req constant uuid:='a7300000-0000-4000-9000-000000000592';
 alt constant uuid:='a7300000-0000-4000-9000-000000000593';
 c uuid; s uuid; t uuid; bankref text; ordinary_credit uuid; ordinary_amount integer; result jsonb; after_return integer;
begin
 select sale_id,customer_id into strict s,c from private.packing_deposit_receipts
 where business_id=d and request_id='a7300000-0000-4000-9000-000000000411';
 select crate_type_id into strict t from private.packing_crate_loans where business_id=d and sale_id=s;
 perform set_config('request.jwt.claim.sub',owner,true);
 perform private.record_owner_packing_return(d,ret,s,c,t,1,1);
 select quantity into strict after_return from private.packing_bare_crate_stock where business_id=d and crate_type_id=t;
 -- The pilot may be paused; an existing refund is still due.
 update private.full_checkout_pilot set enabled=false where singleton;
 begin
  perform private.record_packing_refund_paid(d,c,ret,req,999,'cash');
  raise exception 'Wrong amount accepted' using errcode='PT001';
 exception when invalid_parameter_value then null; end;
 select transfer_reference into bankref from private.deposit_refund_payout_receipts
 where business_id=d and transfer_reference is not null order by transfer_reference limit 1;
 if bankref is null then raise exception 'Missing pre-existing ordinary transfer fixture'; end if;
 begin
   perform private.record_packing_refund_paid(d,c,ret,req,1000,'transfer',bankref);
   raise exception 'Ordinary refund reference reused' using errcode='PT001';
 exception when serialization_failure then null; end;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
  perform private.record_packing_refund_paid(d,c,ret,req,1000,'transfer','PACK-TEST-01');
  raise exception 'Wrong owner recorded payout' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 result:=private.record_packing_refund_paid(d,c,ret,req,1000,'transfer',' pack-test-01 ');
 if not result @> '{"state":"owner_recorded","amount":1000,"method":"transfer"}' or
    private.record_packing_refund_paid(d,c,ret,req,1000,'transfer','PACK-TEST-01') is distinct from result
 then raise exception 'Wrong refund receipt or retry: %',result; end if;
 begin
  perform private.record_packing_refund_paid(d,c,ret,req,1000,'cash');
  raise exception 'Changed retry accepted' using errcode='PT001';
 exception when serialization_failure then null; end;
 begin
  perform private.record_packing_refund_paid(d,c,ret,alt,1000,'cash');
  raise exception 'Duplicate payout accepted' using errcode='PT001';
 exception when serialization_failure then null; end;
 -- Reset the disposable ordinary receipt inside this rollback-only test
 -- to exercise its writer with an unpaid credit. The packing claim remains.
 delete from private.deposit_refund_payout_receipts
 where business_id=d and transfer_reference=bankref
 returning credit_request_id,amount into strict ordinary_credit,ordinary_amount;
 begin
  perform private.record_owner_deposit_refund_payout(d,ordinary_credit,alt,ordinary_amount,'transfer','PACK-TEST-01');
  raise exception 'Packing refund reference reused for an ordinary payout' using errcode='PT001';
 exception when serialization_failure then null; end;
 if (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=t)<>after_return
   or (select count(*) from private.packing_refund_paid where business_id=d and return_request_id=ret)<>1
   or not exists(select from private.depot_refund_transfer_claims where business_id=d and transfer_reference='PACK-TEST-01')
   or has_function_privilege('authenticated','private.record_packing_refund_paid(uuid,uuid,uuid,uuid,integer,text,text)','execute')
 then raise exception 'Payout changed stock or permission, or missing dedupe claim'; end if;
end
$test$;
rollback;
