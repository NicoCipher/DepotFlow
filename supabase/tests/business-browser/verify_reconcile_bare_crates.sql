-- Run inside the disposable posted-returns fixture transaction, before rollback.
do $reconcile$
declare
 a constant uuid:=current_setting('test.depot_a')::uuid;
 b constant uuid:=current_setting('test.depot_b')::uuid;
 k constant text:='crate:nb-medium-heineken20';
 owner_a constant text:='ab980000-0000-4000-8000-000000000001';
 owner_b constant text:='ab980000-0000-4000-8000-000000000002';
 original jsonb; p jsonb; posted jsonb; target uuid; before_count bigint;
begin
 select receipt into original from private.owner_opening_return_receipts where business_id=a;
 select count(*) into before_count from public.crate_types where business_id=a;
 perform set_config('request.jwt.claim.sub',owner_a,true);
 p:=private.reconcile_opening_bare_crate(a,k);
 if not p @> '{"state":"ready","pockets":20,"quantity":1}' or
  (select count(*) from public.crate_types where business_id=a)<>before_count
 then raise exception 'Review missing or has side effects: %',p; end if;
 if private.reconcile_opening_bare_crate(a,'complete:nb')->>'state' is distinct from 'blocked'
 then raise exception 'A brewery pool was offered'; end if;
 perform set_config('request.jwt.claim.sub',owner_b,true);
 begin
  perform private.reconcile_opening_bare_crate(a,k,p->>'token');
  raise exception 'Cross-depot write was accepted';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner_a,true);
 begin
  perform private.reconcile_opening_bare_crate(a,k,repeat('0',64));
  raise exception 'Wrong token was accepted';
 exception when serialization_failure then null; end;
 -- A newer reference release must not invalidate an exact saved raw key.
 insert into private.crate_reference_releases(version) values (2);
 posted:=private.reconcile_opening_bare_crate(a,k,p->>'token');
 if posted is distinct from private.reconcile_opening_bare_crate(a,k,p->>'token')
  or posted->>'state' is distinct from 'posted'
 then raise exception 'Post and exact replay differ'; end if;
 select crate_type_id into target from private.opening_bare_crate_transfers where business_id=a and source_key=k;
 if (select quantity from public.empty_crate_stock where business_id=a and crate_type_id=target) is distinct from 1
  or not exists(select from public.crate_types where business_id=a and id=target and variant='nb-medium-heineken20' and pocket_count=20)
  or (select receipt from private.owner_opening_return_receipts where business_id=a) is distinct from original
  or (select count(*) from private.opening_bare_crate_transfers where business_id=a)<>1
  or exists(select from private.opening_bare_crate_transfers where business_id=b)
 then raise exception 'Reconciliation effects were wrong'; end if;

 target:=public.create_business_crate_type(a,gen_random_uuid(),'NBL crate','NB',24,'nb-general24');
 perform public.count_business_empty_crates(a,gen_random_uuid(),target,2,0,(now() at time zone 'Africa/Lagos')::date);
 p:=private.reconcile_opening_bare_crate(a,'crate:nb-general24');
 if p->>'reason' is distinct from 'stock_already_exists' or
  (select quantity from public.empty_crate_stock where business_id=a and crate_type_id=target) is distinct from 2
 then raise exception 'Existing stock was not protected: %',p; end if;
 if has_function_privilege('authenticated','private.reconcile_opening_bare_crate(uuid,text,text)','execute')
  or exists(select from private.business_sales_gate where enabled)
 then raise exception 'An unpublished action or checkout was exposed'; end if;
end $reconcile$;
