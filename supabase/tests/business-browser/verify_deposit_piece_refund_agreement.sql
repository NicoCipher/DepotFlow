-- Rehearsal only: prove existing return engine can refund separate packaging
-- components. Seed the hypothetical receipt inside a savepoint, not through
-- checkout. The actual custom checkout writer still needs its own proof.
savepoint piece_refund_agreement;
update private.business_crate_count_gate set enabled=true;
update private.business_bottle_count_gate set enabled=true;
do $piece$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner_id constant uuid:='a7300000-0000-4000-8000-000000000002';
 other_id constant uuid:='a7300000-0000-4000-8000-000000000003';
 crate constant uuid:='a7300000-0000-4000-9000-000000000031';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 receipt_first constant uuid:='a7300000-0000-4000-9000-000000001098';
 receipt_crate constant uuid:='a7300000-0000-4000-9000-000000001099';
 receipt_last constant uuid:='a7300000-0000-4000-9000-000000001100';
 sale uuid; saved jsonb;
begin
 select sale_id,components->0 into strict sale,saved from private.sale_deposit_liabilities where business_id=d;
 if saved->>'kind'<>'complete-set' or (saved->>'quantity')::int<>1 or (saved->>'pockets')::int<>20 then
   raise exception 'Fixture must represent one 20-bottle set'; end if;
 -- Test-only proposed shape: same existing liability component vocabulary,
 -- separate crate and bottles, Walnik fixed amounts. Never edit real receipts.
 update private.sale_deposit_liabilities
 set amount=12500,components=jsonb_build_array(
   saved||'{"kind":"bare-crate","quantity":1,"unitAmount":2500}'::jsonb,
   saved||'{"kind":"loose-bottle","quantity":20,"unitAmount":500}'::jsonb)
 where business_id=d and sale_id=sale;
 perform set_config('request.jwt.claim.sub',other_id::text,true);
 begin
  perform private.accept_exact_deposit_return(d,sale,receipt_first,product,'loose-bottle',3,null,0,'A return bottle',3);
  raise exception 'Cross-depot refund accepted';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 if private.accept_exact_deposit_return(d,sale,receipt_first,product,'loose-bottle',3,null,0,'A return bottle',3)<>1500
 or private.accept_exact_deposit_return(d,sale,receipt_first,product,'loose-bottle',3,null,0,'A return bottle',3)<>1500
 then raise exception 'Partial bottle return must credit exactly 1500 once'; end if;
 if private.accept_exact_deposit_return(d,sale,receipt_crate,product,'bare-crate',1,crate,1,null,0)<>2500
 then raise exception 'Crate return must credit 2500 before completing the set'; end if;
 if private.accept_exact_deposit_return(d,sale,receipt_last,product,'loose-bottle',17,null,0,'A return bottle',17)<>8500
 then raise exception 'Remaining bottles must credit 8500'; end if;
 if (select sum(amount) from private.deposit_return_credits where business_id=d and sale_id=sale)<>12500
 or (select count(*) from private.deposit_return_credits where business_id=d and sale_id=sale)<>3
 or (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=crate)<>1
 or (select quantity from public.empty_bottle_stock where business_id=d and bottle_type='A return bottle')<>20
 then raise exception 'Refund or physical stock did not reconcile'; end if;
 begin
  perform private.accept_exact_deposit_return(d,sale,gen_random_uuid(),product,'loose-bottle',1,null,0,'A return bottle',1);
  raise exception 'Return exceeded original deposited bottles';
 exception when invalid_parameter_value then null; end;
end $piece$;
rollback to savepoint piece_refund_agreement;
release savepoint piece_refund_agreement;
