-- Tests receipts only. No money movement or production connection.
update private.business_sales_gate set enabled=false where singleton;
do $payout$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant uuid:='a7300000-0000-4000-8000-000000000002';
 wrong_owner constant uuid:='a7300000-0000-4000-8000-000000000003';
 credit constant uuid:='a7300000-0000-4000-9000-000000000099';
 req constant uuid:='a7300000-0000-4000-9000-000000000100';
 result jsonb;
begin
 if not exists(select from private.deposit_return_credits where business_id=d and request_id=credit)
  or exists(select from private.deposit_refund_payout_receipts)
 then raise exception 'An earned credit was recorded as paid before owner confirmation'; end if;
 perform set_config('request.jwt.claim.sub',wrong_owner::text,true);
 begin
  perform private.record_owner_deposit_refund_payout(d,credit,req,3000,'transfer','TEST-001');
  raise exception 'A different owner was allowed to record payment';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner::text,true);
 begin
  perform private.record_owner_deposit_refund_payout(d,credit,req,2999,'cash');
  raise exception 'Wrong payout amount was accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform private.record_owner_deposit_refund_payout(d,credit,req,3000,'transfer');
  raise exception 'Transfer without evidence was accepted';
 exception when invalid_parameter_value then null; end;
 result:=private.record_owner_deposit_refund_payout(d,credit,req,3000,'transfer','TEST-001');
 if not result @> '{"state":"owner_recorded","amount":3000,"method":"transfer"}'
  or result is distinct from private.record_owner_deposit_refund_payout(d,credit,req,3000,'transfer',' test-001 ')
 then raise exception 'Ownership or retry receipt failed'; end if;
 begin
  perform private.record_owner_deposit_refund_payout(d,credit,req,3000,'cash');
  raise exception 'Retry changed the payment evidence';
 exception when serialization_failure then null; end;
 begin
  perform private.record_owner_deposit_refund_payout(d,credit,gen_random_uuid(),3000,'transfer','TEST-002');
  raise exception 'Another request recorded the same earned credit again';
 exception when serialization_failure then null; end;
 if (select count(*) from private.deposit_refund_payout_receipts where business_id=d)<>1
  or (select amount from private.deposit_return_credits where business_id=d and request_id=credit) is distinct from 3000
  or (select amount from public.money_owed where business_id=d) is distinct from 500
  or exists(select from private.business_sales_gate where enabled)
  or has_function_privilege('authenticated','private.record_owner_deposit_refund_payout(uuid,uuid,uuid,integer,text,text)','execute')
 then raise exception 'Payout receipt unexpectedly affected credit, stock, debt or sales'; end if;
end $payout$;
