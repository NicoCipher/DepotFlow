-- Disposable full schema already contains one ordinary and one paid packing sale.
begin;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 s uuid; ordinary uuid; value jsonb; before_return jsonb; paid integer;
begin
 select r.sale_id,r.amount into strict s,paid from private.packing_deposit_receipts r
 where r.business_id=d and r.request_id='a7300000-0000-4000-9000-000000000411';
 select x.id into strict ordinary from public.sales x
 where x.business_id=d and not exists(select from private.packing_crate_loans l where l.business_id=d and l.sale_id=x.id)
 order by x.created_at,x.id limit 1;
 if has_function_privilege('anon','public.owner_read_registered_packing_receipt(uuid,uuid)','execute')
   or has_function_privilege('service_role','public.owner_read_registered_packing_receipt(uuid,uuid)','execute')
 then raise exception 'Receipt has an unexpected reader'; end if;
 update private.full_checkout_pilot set enabled=false where singleton;
 update private.packing_checkout_gate set enabled=false where business_id=d;
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
   perform public.owner_read_registered_packing_receipt(d,s);
   raise exception 'Other owner sees packing receipt' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 value:=public.owner_read_registered_packing_receipt(d,ordinary);
 if value is distinct from jsonb_build_object('status','ordinary','saleId',ordinary)
 then raise exception 'An ordinary receipt is not reported distinctly'; end if;
 before_return:=public.owner_read_registered_packing_receipt(d,s);
 if before_return->>'status' is distinct from 'packing'
   or before_return->>'saleId' is distinct from s::text
   or (before_return#>>'{packingDeposit,amount}')::int is distinct from paid
   or jsonb_array_length(before_return->'packing')<1
 then raise exception 'Posted packing details or deposit do not match the original receipt'; end if;
 reset role;
 update private.packing_crate_loans set returned=issued where business_id=d and sale_id=s;
 set local role authenticated;
 if public.owner_read_registered_packing_receipt(d,s) is distinct from before_return
 then raise exception 'Returning a crate changed the original sale receipt'; end if;
 reset role;
 update private.packing_deposit_receipts set amount=amount+1 where business_id=d and sale_id=s;
 set local role authenticated;
 begin
   perform public.owner_read_registered_packing_receipt(d,s);
   raise exception 'Inconsistent packed deposit should not be presented' using errcode='PT001';
 exception when check_violation then null; end;
 reset role;
end
$test$;
rollback;
