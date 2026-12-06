-- App-facing payout functions use the real credit from the completed return.
do $confirm$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner_id constant uuid:='a7300000-0000-4000-8000-000000000002';
 wrong_owner constant uuid:='a7300000-0000-4000-8000-000000000003';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 credit uuid; k uuid:=gen_random_uuid(); paid jsonb; other jsonb; stock integer; debt integer;
begin
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 select (v->>'refundKey')::uuid into strict credit
 from jsonb_array_elements(public.owner_customer_refunds_due(d,customer)) v where v->>'amount'='3500';
 select sum(quantity) into stock from public.empty_bottle_stock where business_id=d;
 select amount into debt from public.money_owed where business_id=d and customer_id=customer;
 begin
  perform public.record_customer_refund_paid(d,customer,credit,k,3500,'transfer');
  raise exception 'Transfer without reference was recorded';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.record_customer_refund_paid(d,customer,credit,k,1,'cash');
  raise exception 'Wrong amount was recorded';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.record_customer_refund_paid(d,gen_random_uuid(),credit,k,3500,'cash');
  raise exception 'Wrong customer was accepted';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',wrong_owner::text,true);
 begin
  perform public.owner_customer_refunds_due(d,customer);
  raise exception 'Other owner saw these refunds';
 exception when insufficient_privilege then null; end;
 begin
  perform public.record_customer_refund_paid(d,customer,credit,k,3500,'cash');
  raise exception 'Other owner recorded the refund';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 paid:=public.record_customer_refund_paid(d,customer,credit,k,3500,'transfer','TRANSFER-REF-957');
 other:=public.record_customer_refund_paid(d,customer,credit,gen_random_uuid(),3500,'cash');
 if paid is distinct from '{"state":"recorded","amount":3500,"method":"transfer"}'::jsonb
  or public.record_customer_refund_paid(d,customer,credit,k,3500,'transfer','TRANSFER-REF-957') is distinct from paid
  or other is distinct from '{"state":"already_recorded","amount":3500,"method":"transfer"}'::jsonb
  or public.owner_customer_refunds_due(d,customer) @> jsonb_build_array(jsonb_build_object('refundKey',credit))
  or (select count(*) from private.deposit_refund_payout_receipts where business_id=d and credit_request_id=credit)<>1
  or (select sum(quantity)::integer from public.empty_bottle_stock where business_id=d) is distinct from stock
  or (select amount from public.money_owed where business_id=d and customer_id=customer) is distinct from debt
  or has_function_privilege('anon','public.record_customer_refund_paid(uuid,uuid,uuid,uuid,integer,text,text)','execute')
 then raise exception 'Refund receipt, retry, isolation, or unrelated balances were wrong'; end if;
end $confirm$;
