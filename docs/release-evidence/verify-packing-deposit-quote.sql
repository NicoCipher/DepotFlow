-- Disposable verification of exact crate-only owner terms, no cash collection.
begin;
do $quote$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 crate_a constant uuid:='a7300000-0000-4000-9000-000000000031';
 crate_b constant uuid:='a7300000-0000-4000-9000-000000000032';
 terms jsonb;
 quote jsonb;
 revision bigint;
 selection jsonb:=jsonb_build_array(
   jsonb_build_object('crateTypeId',crate_b,'quantity',2),jsonb_build_object('crateTypeId',crate_a,'quantity',1));
 original_ledgers jsonb;
begin
 if (select enabled from private.business_sales_gate where singleton)
    or (select enabled from private.business_customer_payment_gate where singleton)
 then raise exception 'Packing quotes require broad gates closed in this test'; end if;
 update private.full_checkout_pilot set enabled=true,business_id=d where singleton;

 perform set_config('request.jwt.claim.sub',owner,true);
 revision := (private.owner_depot_deposit_terms(d)->>'revision')::bigint;
 terms := private.save_owner_depot_deposit_terms(d,revision,100,jsonb_build_array(
   jsonb_build_object('crateTypeId',crate_a,'completeAmount',3000,'crateOnlyAmount',1000),
   jsonb_build_object('crateTypeId',crate_b,'completeAmount',4000,'crateOnlyAmount',1500)));
 revision := (terms->>'revision')::bigint;
 select jsonb_build_array((select count(*) from public.sales where business_id=d),
   (select count(*) from private.sale_deposit_liabilities where business_id=d),
   (select count(*) from private.packing_crate_loans where business_id=d),
   (select count(*) from public.stock_movements where business_id=d)) into original_ledgers;
 quote:=private.resolve_packing_deposit_quote(d,revision,selection);
 if not quote @> jsonb_build_object('termsRevision',revision,'amount',4000)
    or quote#>>'{crates,0,crateTypeId}' is distinct from crate_a::text
    or quote#>>'{crates,0,unitAmount}' is distinct from '1000'
    or quote#>>'{crates,1,amount}' is distinct from '3000'
 then raise exception 'Wrong exact packing quote: %',quote; end if;

 perform set_config('request.jwt.claim.sub',other,true);
 begin
  perform private.resolve_packing_deposit_quote(d,revision,selection);
  raise exception 'Unauthorized owner got private rates' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 begin
  perform private.resolve_packing_deposit_quote(d,revision,
   '[{"crateTypeId":"a7300000-0000-4000-9000-000000000031","quantity":1,"unitAmount":1}]');
  raise exception 'A caller-provided rate was accepted' using errcode='PT001';
 exception when invalid_parameter_value then null; end;
 begin
  perform private.resolve_packing_deposit_quote(d,revision,
   '[{"crateTypeId":"a7300000-0000-4000-9000-000000000031","quantity":1},{"crateTypeId":"a7300000-0000-4000-9000-000000000031","quantity":1}]');
  raise exception 'Duplicate crate identities were accepted' using errcode='PT001';
 exception when invalid_parameter_value then null; end;
 terms := private.save_owner_depot_deposit_terms(d,revision,100,jsonb_build_array(
   jsonb_build_object('crateTypeId',crate_a,'completeAmount',3000,'crateOnlyAmount',1200),
   jsonb_build_object('crateTypeId',crate_b,'completeAmount',4000,'crateOnlyAmount',null)));
 begin
  perform private.resolve_packing_deposit_quote(d,revision,selection);
  raise exception 'Stale quote still valid' using errcode='PT001';
 exception when serialization_failure then null; end;
 revision := (terms->>'revision')::bigint;
 begin
  perform private.resolve_packing_deposit_quote(d,revision,selection);
  raise exception 'Fell back to a complete-set rate' using errcode='PT001';
 exception when invalid_parameter_value then null; end;

 -- Historical term no longer matches the reviewed physical package.
 alter table public.crate_types disable trigger legacy_scope_business_write;
 update public.crate_types set variant='fixture-packing-shape-changed' where id=crate_a and business_id=d;
 alter table public.crate_types enable trigger legacy_scope_business_write;
 begin
  perform private.resolve_packing_deposit_quote(d,revision,
    jsonb_build_array(jsonb_build_object('crateTypeId',crate_a,'quantity',1)));
  raise exception 'Physically reconfigured crate still priced' using errcode='PT001';
 exception when serialization_failure then null; end;

 if original_ledgers is distinct from jsonb_build_array(
   (select count(*) from public.sales where business_id=d),
   (select count(*) from private.sale_deposit_liabilities where business_id=d),
   (select count(*) from private.packing_crate_loans where business_id=d),
   (select count(*) from public.stock_movements where business_id=d))
   or has_function_privilege('authenticated','private.resolve_packing_deposit_quote(uuid,bigint,jsonb)','execute')
   or has_function_privilege('anon','private.resolve_packing_deposit_quote(uuid,bigint,jsonb)','execute')
   or has_function_privilege('service_role','private.resolve_packing_deposit_quote(uuid,bigint,jsonb)','execute')
 then raise exception 'Quote mutated ledgers or widened grants'; end if;
end;
$quote$;
rollback;
