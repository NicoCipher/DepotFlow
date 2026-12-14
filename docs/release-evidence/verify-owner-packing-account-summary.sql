-- The full-schema disposable fixture already has one issued carry crate.
begin;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 c uuid; s uuid; t uuid; outstanding bigint; num_loans bigint;
 cursor_row jsonb; first jsonb; second jsonb; combined jsonb; seen bigint;
begin
 select sale_id,customer_id into strict s,c from private.packing_deposit_receipts
 where business_id=d and request_id='a7300000-0000-4000-9000-000000000411';
 select crate_type_id into strict t from private.packing_crate_loans where business_id=d and sale_id=s;
 -- Create differently shaped read-only fixture loans for the very same owner.
 -- They never affect physical stock, receipts, or anything outside rollback.
 insert into private.packing_crate_loans(business_id,sale_id,crate_type_id,customer_id,crate_label,issued,returned,deposit_per_crate,created_at)
 select d,sx.id,t,c,'Fixture crate',2,case when n%3=0 then 2 else 1 end,0,'2026-12-13T11:00:00Z'::timestamptz
 from (select p.id,row_number() over(order by p.id) n
  from public.sales p where p.business_id=d and p.customer_id=c and p.id<>s
    and not exists(select from private.packing_crate_loans l where l.business_id=d and l.sale_id=p.id and l.crate_type_id=t)
  order by p.id limit 20) sx;
 -- Bulk growth is covered in the isolated companion without creating fixture
 -- sales here. This test uses actual seeded tenant identities and constraints.
 select coalesce(sum(l.issued-l.returned),0),count(*) into outstanding,num_loans
 from private.packing_crate_loans l where l.business_id=d and l.customer_id=c and l.returned<l.issued;
 update private.full_checkout_pilot set enabled=false where singleton;
 update private.packing_checkout_gate set enabled=false where business_id=d;
 if has_function_privilege('anon','public.owner_packing_account_summary(uuid,uuid,timestamptz,uuid,uuid)','execute')
 or has_function_privilege('service_role','public.owner_packing_account_summary(uuid,uuid,timestamptz,uuid,uuid)','execute')
 or has_table_privilege('authenticated','private.packing_crate_loans','select')
 then raise exception 'Packing balance scope escaped private ledger'; end if;
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
   perform public.owner_packing_account_summary(d,c);
   raise exception 'Other owner can read packing account' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 first:=public.owner_packing_account_summary(d,c);
 if (first->>'outstandingCrates')::bigint<>outstanding or (first->>'outstandingLoans')::bigint<>num_loans
    or jsonb_array_length(first->'loans')<>least(num_loans,12)
 then raise exception 'Paused owner summary is incomplete or miscounted'; end if;
 cursor_row:=first->'next';
 if cursor_row<>'null'::jsonb then
   second:=public.owner_packing_account_summary(d,c,(cursor_row->>'at')::timestamptz,
     (cursor_row->>'saleId')::uuid,(cursor_row->>'crateTypeId')::uuid);
   combined:=(first->'loans')||(second->'loans');
   select count(distinct (z->>'saleId',z->>'crateTypeId')) into seen from jsonb_array_elements(combined) z;
   if seen<>jsonb_array_length(combined) or (second->>'outstandingCrates')::bigint<>outstanding
   then raise exception 'Paged balance duplicated a debt or lost the full total'; end if;
 end if;
 begin
   perform public.owner_packing_account_summary(d,c,now());
   raise exception 'Malformed cursor accepted' using errcode='PT001';
 exception when invalid_parameter_value then null; end;
 reset role;
end
$test$;
rollback;
