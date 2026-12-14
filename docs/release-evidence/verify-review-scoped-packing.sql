begin;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 c constant uuid:='a7300000-0000-4000-9000-000000000051';
 sale_count integer; packing jsonb; t uuid; q jsonb;
begin
 perform set_config('request.jwt.claim.sub',owner,true);
 select crate_type_id into strict t from public.products
 where business_id=d and id='a7300000-0000-4000-9000-000000000041';
 packing:=jsonb_build_array(jsonb_build_object('crateTypeId',t,'quantity',1));
 insert into private.packing_checkout_gate(business_id,enabled) values(d,true);
 select count(*) into sale_count from public.sales where business_id=d;
 alter table public.customers disable trigger legacy_scope_business_write;
 update public.customers set empties_deposit_required=false where business_id=d and id=c;
 alter table public.customers enable trigger legacy_scope_business_write;
 if not private.review_scoped_packing(d,c,packing) @> '{"state":"no_deposit","amount":0,"termsRevision":null}'
 then raise exception 'Trusted-customer review incorrectly charged a deposit'; end if;
 alter table public.customers disable trigger legacy_scope_business_write;
 update public.customers set empties_deposit_required=true where business_id=d and id=c;
 alter table public.customers enable trigger legacy_scope_business_write;
 q:=private.review_scoped_packing(d,c,packing);
 if not q @> '{"state":"deposit_due","amount":1200}' or (q->>'termsRevision')::bigint<1
 then raise exception 'Current exact crate-only price was not used: %',q; end if;
 begin
  perform private.review_scoped_packing(d,c,jsonb_set(packing,'{0,quantity}','2'));
  raise exception 'Unavailable stock treated as available' using errcode='PT001';
 exception when serialization_failure then null; end;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
  perform private.review_scoped_packing(d,c,packing);
  raise exception 'Wrong owner got stock review' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 begin
  perform private.review_scoped_packing(d,'00000000-0000-0000-0000-000000000001',packing);
  raise exception 'Untracked customer got stock review' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 if (select count(*) from public.sales where business_id=d)<>sale_count
  or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=t)<>1
  or has_function_privilege('authenticated','private.review_scoped_packing(uuid,uuid,jsonb)','execute')
 then raise exception 'Review exposed a role, sold drinks, or moved stock'; end if;
end
$test$;
rollback;
