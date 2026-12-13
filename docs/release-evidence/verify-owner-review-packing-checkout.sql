begin;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 request constant uuid:='a7300000-0000-4000-9000-000000000411';
 absent constant uuid:='a7300000-0000-4000-9000-000000000610';
 close_only constant uuid:='a7300000-0000-4000-9000-000000000616';
 c uuid; s uuid; t uuid; ordinary uuid; selection jsonb; saved jsonb; quantity integer; n bigint;
begin
 select sale_id,customer_id into strict s,c from private.packing_deposit_receipts
 where business_id=d and request_id='a7300000-0000-4000-9000-000000000411';
 select crate_type_id into strict t from private.packing_crate_loans where business_id=d and sale_id=s;
 select pcs.quantity into strict quantity from private.packing_bare_crate_stock pcs
   where pcs.business_id=d and pcs.crate_type_id=t;
 select count(*) into n from public.sales where business_id=d;
 select request_id into strict ordinary from public.sales sx
   where sx.business_id=d and sx.request_id is not null and sx.request_id<>request
     and not exists(select from private.packing_crate_loans p where p.business_id=d and p.sale_id=sx.id)
   order by sx.request_id limit 1;
 selection:=jsonb_build_array(jsonb_build_object('crateTypeId',t,'quantity',1));
 update private.full_checkout_pilot set enabled=true,business_id=d where singleton;
 update private.exact_checkout_gate set enabled=true,business_id=d,price_version='exact-naira10-per-line-v4' where singleton;
 insert into private.packing_checkout_gate(business_id,enabled) values(d,true)
   on conflict(business_id) do update set enabled=excluded.enabled;
 if has_function_privilege('anon','public.owner_packing_checkout_options(uuid)','execute')
  or has_function_privilege('service_role','public.owner_check_packing_checkout(uuid,uuid)','execute')
  or has_function_privilege('authenticated','private.review_scoped_packing(uuid,uuid,jsonb)','execute')
 then raise exception 'Unexpected packing role permission'; end if;
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
   perform public.owner_packing_checkout_options(d);
   raise exception 'Foreign owner read verified available crates' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 begin
   perform public.owner_check_packing_checkout(d,request);
   raise exception 'Foreign owner recovered packing sale' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 begin
   perform public.owner_resolve_registered_packing_checkout(d,request,c,selection,true);
   raise exception 'Foreign owner used normal packing recovery' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 if not public.owner_packing_checkout_options(d) @> jsonb_build_array(jsonb_build_object('id',t,'available',quantity))
 then raise exception 'Verified packing stock was not used'; end if;
 if not public.owner_review_packing_checkout(d,c,selection) @> jsonb_build_object('customerId',c,'state','deposit_due')
 then raise exception 'Exact named customer quote failed'; end if;
 begin
   perform public.owner_review_packing_checkout(d,absent,selection);
   raise exception 'Unknown customer got a quote' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 saved:=public.owner_check_packing_checkout(d,request);
 if not saved @> jsonb_build_object('status','saved','saleId',s)
    or not saved @> '{"packingDeposit":{"amount":1000}}'::jsonb
 then raise exception 'Saved packing receipt not recovered'; end if;
 if public.owner_resolve_registered_packing_checkout(d,request,c,selection) is distinct from saved
   or public.owner_resolve_registered_packing_checkout(d,request,c,selection,true) is distinct from saved
   or public.owner_resolve_registered_packing_checkout(d,request,absent,selection,true) is distinct from '{"status":"unknown","canClose":false}'::jsonb
   or public.owner_resolve_registered_packing_checkout(d,ordinary,c,selection,true) is distinct from '{"status":"unknown","canClose":false}'::jsonb
   or public.owner_resolve_registered_packing_checkout(d,request,c,
       jsonb_build_array(jsonb_build_object('crateTypeId',t,'quantity',2)),true)
       is distinct from '{"status":"unknown","canClose":false}'::jsonb
   or public.owner_resolve_registered_packing_checkout(d,absent,c,
       jsonb_build_array(jsonb_build_object('crateTypeId',absent,'quantity',1)),true)
       is distinct from '{"status":"unknown","canClose":false}'::jsonb
 then raise exception 'Normal recovery mixed a customer, original receipt or ordinary sale'; end if;
 if public.owner_check_packing_checkout(d,ordinary) is distinct from '{"status":"unknown"}'::jsonb
 then raise exception 'Ordinary sale is not a packing resolution'; end if;
 reset role;
 update private.full_checkout_pilot set enabled=false where singleton;
 update private.packing_checkout_gate set enabled=false where business_id=d;
 set local role authenticated;
 if public.owner_packing_checkout_options(d) is distinct from '[]'::jsonb
    or public.owner_check_packing_checkout(d,request) is distinct from saved
    or public.owner_check_packing_checkout(d,absent) is distinct from '{"status":"unknown"}'::jsonb
 then raise exception 'Paused recovery or options changed'; end if;
 if public.owner_resolve_registered_packing_checkout(d,absent,c,selection) is distinct from '{"status":"unknown","canClose":true}'::jsonb
   or public.owner_resolve_registered_packing_checkout(d,close_only,c,selection,true) is distinct from '{"status":"closed"}'::jsonb
   or public.owner_resolve_registered_packing_checkout(d,close_only,c,selection) is distinct from '{"status":"closed"}'::jsonb
 then raise exception 'Paused normal packing close is not explicit or recoverable'; end if;
 begin
   perform public.owner_review_packing_checkout(d,c,selection);
   raise exception 'Paused depot obtained a new quote' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 reset role;
 if (select count(*) from public.sales where business_id=d)<>n
    or (select pcs.quantity from private.packing_bare_crate_stock pcs where pcs.business_id=d and pcs.crate_type_id=t)<>quantity
    or exists(select from private.business_sale_request_fences where business_id=d and request_id=absent)
 then raise exception 'A quote or recovery wrote stock, sale, or cancellation fence'; end if;
end
$test$;
rollback;
