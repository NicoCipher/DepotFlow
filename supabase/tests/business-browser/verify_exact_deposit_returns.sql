-- Appended inside the disposable sale/charge fixture before rollback.
update private.business_crate_count_gate set enabled=true;
update private.business_bottle_count_gate set enabled=true;
do $return_test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant uuid:='a7300000-0000-4000-8000-000000000002';
 wrong_owner constant uuid:='a7300000-0000-4000-8000-000000000003';
 crate constant uuid:='a7300000-0000-4000-9000-000000000031';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 receipt constant uuid:='a7300000-0000-4000-9000-000000000099';
 sale uuid;
begin
 select sale_id into sale from private.sale_deposit_liabilities where business_id=d;
 perform set_config('request.jwt.claim.sub',owner::text,true);
 -- An ordinary write may not use the settlement guard without its proof.
 begin
  update public.crate_obligations set quantity=0 where business_id=d and crate_type_id=crate;
  raise exception 'An unverified obligation decrement was accepted';
 exception when insufficient_privilege then null; end;
 begin
  perform private.accept_exact_deposit_return(d,sale,receipt,product,'complete-set',1,crate,1,'A return bottle',19);
  raise exception 'Incomplete crate earned a full refund credit';
 exception when invalid_parameter_value then null; end;
 begin
  perform private.accept_exact_deposit_return(d,sale,receipt,product,'complete-set',1,crate,1,'Other bottle',20);
  raise exception 'Different bottle earned a refund credit';
 exception when invalid_parameter_value then null; end;
 perform set_config('request.jwt.claim.sub',wrong_owner::text,true);
 begin
  perform private.accept_exact_deposit_return(d,sale,receipt,product,'complete-set',1,crate,1,'A return bottle',20);
  raise exception 'Cross-depot return was accepted';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner::text,true);

 -- Deliberate failure on the second stock leg rolls the crate leg and both
 -- obligation changes back. A fresh retry can then succeed without duplicates.
 create function pg_temp.reject_test_bottle() returns trigger language plpgsql as $fail$
 begin raise exception 'Late intake fixture failure' using errcode='23514'; end $fail$;
 create trigger reject_test_bottle before insert on public.empty_bottle_stock
  for each row execute function pg_temp.reject_test_bottle();
 begin
  perform private.accept_exact_deposit_return(d,sale,receipt,product,'complete-set',1,crate,1,'A return bottle',20);
  raise exception 'Expected the late bottle write to fail';
 exception when check_violation then
  if sqlerrm is distinct from 'Late intake fixture failure' then raise; end if;
 end;
 drop trigger reject_test_bottle on public.empty_bottle_stock;
 if exists(select from private.deposit_return_credits) or exists(select from public.empty_crate_stock where business_id=d)
  or (select quantity from public.crate_obligations where business_id=d and crate_type_id=crate) is distinct from 1
  or (select quantity from public.bottle_obligations where business_id=d and bottle_type='A return bottle') is distinct from 20
 then raise exception 'Failed intake changed stock or obligations'; end if;

 if private.accept_exact_deposit_return(d,sale,receipt,product,'complete-set',1,crate,1,'A return bottle',20)<>3000
  or private.accept_exact_deposit_return(d,sale,receipt,product,'complete-set',1,crate,1,'A return bottle',20)<>3000
 then raise exception 'Refund credit or its exact replay was wrong'; end if;
 begin
  perform private.accept_exact_deposit_return(d,sale,gen_random_uuid(),product,'complete-set',1,crate,1,'A return bottle',20);
  raise exception 'A second request exceeded the charged units';
 exception when invalid_parameter_value then null; end;
 if (select count(*) from private.deposit_return_credits where business_id=d and amount=3000 and crate_audit is not null and bottle_audit is not null)<>1
  or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate) is distinct from 1
  or (select quantity from public.empty_bottle_stock where business_id=d and bottle_type='A return bottle') is distinct from 20
  or (select quantity from public.crate_obligations where business_id=d and crate_type_id=crate) is distinct from 0
  or (select quantity from public.bottle_obligations where business_id=d and bottle_type='A return bottle') is distinct from 0
  or (select amount from public.money_owed where business_id=d) is distinct from 500
  or exists(select from private.deposit_return_obligation_context)
  or has_function_privilege('authenticated','private.accept_exact_deposit_return(uuid,uuid,uuid,uuid,text,integer,uuid,integer,text,integer)','execute')
 then raise exception 'Refund credit, stock, obligations or privileges differ from the verified return'; end if;
end $return_test$;
