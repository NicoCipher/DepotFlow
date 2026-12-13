-- Append to the existing synthetic setup/posted returns transaction.
do $opening_pack$
declare
 d constant uuid:=current_setting('test.depot_a')::uuid;
 owner constant text:='ab980000-0000-4000-8000-000000000001';
 k constant text:='crate:nb-medium-heineken20';
 request constant uuid:='ab980000-0000-4000-9000-000000000477';
 activation constant uuid:='ab980000-0000-4000-9000-000000000478';
 c uuid; original jsonb; preview jsonb; moved jsonb; attestation jsonb; rev bigint;
begin
 perform set_config('request.jwt.claim.sub',owner,true);
 select receipt into strict original from private.owner_opening_return_receipts where business_id=d;
 preview:=private.reconcile_opening_bare_crate(d,k);
 if not preview @> '{"state":"ready","quantity":1}' then raise exception 'Fixture lacks a verified held crate: %',preview; end if;
 c:=public.create_business_crate_type(d,gen_random_uuid(),'Medium Heineken crate','NB',20,'nb-medium-heineken20');
 preview:=private.reconcile_opening_bare_crate(d,k);
 begin
  perform private.reclassify_reviewed_packing_bare_crates(d,request,c,1,1,0);
  raise exception 'Unposted setup reserve was moved into packing' using errcode='PT027';
 exception when insufficient_privilege then null; end;
 if exists(select from private.packing_bare_crate_stock where business_id=d and crate_type_id=c)
  or exists(select from private.opening_bare_crate_transfers where business_id=d and source_key=k)
 then raise exception 'Pre-opening attempt left effects'; end if;

 moved:=private.reconcile_opening_bare_crate(d,k,preview->>'token');
 if moved is distinct from private.reconcile_opening_bare_crate(d,k,preview->>'token')
  or not moved @> '{"state":"posted","quantity":1}'
 then raise exception 'Opening stock was not posted once'; end if;
 -- Reuse the scoped pilot activation; no trigger is skipped or gate opened.
 attestation:=public.review_depot_pilot_opening(d);
 if not public.review_depot_pilot_opening(d,activation,attestation->>'reviewToken',true,true) @> '{"state":"saved"}'
 then raise exception 'Could not record the fixture owner review'; end if;
 update private.full_checkout_pilot set business_id=d,enabled=false where singleton;
 perform private.activate_reviewed_depot_pilot(d,activation);
 if public.can_record_business_sale(d) then raise exception 'Opening fixture opened checkout'; end if;
 select packing_count_revision into strict rev from public.empty_crate_stock
  where business_id=d and crate_type_id=c and quantity=1;
 perform private.reclassify_reviewed_packing_bare_crates(d,request,c,1,1,rev);
 perform private.reclassify_reviewed_packing_bare_crates(d,request,c,1,1,rev);
 begin
  perform private.reconcile_opening_bare_crate(d,k,preview->>'token');
  raise exception 'Active depot re-posted opening stock' using errcode='PT027';
 exception when insufficient_privilege then null; end;
 if (select quantity from public.empty_crate_stock where business_id=d and crate_type_id=c) is distinct from 0
  or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=c) is distinct from 1
  or (select count(*) from private.opening_bare_crate_transfers where business_id=d and source_key=k)<>1
  or (select count(*) from private.packing_crate_reclassifications where business_id=d and review_id=request)<>1
  or (select receipt from private.owner_opening_return_receipts where business_id=d) is distinct from original
 then raise exception 'Opening reserve duplicated or history changed'; end if;
end;
$opening_pack$;
