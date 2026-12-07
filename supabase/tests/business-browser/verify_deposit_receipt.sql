-- The committed atomic checkout fixture provides an original immutable deposit.
do $receipt$
declare
 token uuid; ordinary uuid; sale_row uuid; checked jsonb; previous jsonb; split jsonb; d constant uuid:='a7300000-0000-4000-9000-000000000001';
begin
 select verification_token,id into strict token,sale_row from public.sales where business_id=d and request_id='a7300000-0000-4000-9000-000000000109';
 select verification_token into strict ordinary from public.sales where business_id=d and request_id='a7300000-0000-4000-9000-000000000061';
 -- Neither a random token nor a sale request ID can publish a receipt.
 if public.verify_receipt(gen_random_uuid()) is not null
  or public.verify_receipt('a7300000-0000-4000-9000-000000000109') is not null then
  raise exception 'Receipt token boundary changed';
 end if;
 perform set_config('request.jwt.claim.sub','',true);
 execute 'set local role anon';
 checked:=public.verify_receipt(token);
 previous:=public.verify_receipt(ordinary);
 execute 'reset role';
 if not checked @> '{"kind":"sale","amount":7500,"total":8000,"balance":500,"refundable_deposit":{"amount":4500,"method":"transfer"}}'
  or checked->'refundable_deposit' is distinct from '{"amount":4500,"method":"transfer","original_empties":[{"drink":"Star Radler 45 cl","crates":1,"bottles":20}]}'::jsonb
  or not previous @> '{"kind":"sale","amount":7500,"total":8000,"balance":500}'
  or checked ?| array['business_id','actor_id','request_id','customer_id','components','saleId'] then
  raise exception 'Public receipt totals or visibility changed: %',checked;
 end if;
 split:=private.original_deposit_empties(d,sale_row,'[
  {"productId":"a7300000-0000-4000-9000-000000000041","kind":"bare-crate","quantity":2},
  {"productId":"a7300000-0000-4000-9000-000000000041","kind":"loose-bottle","quantity":5}
 ]');
 if split is distinct from '[{"drink":"Star Radler 45 cl","crates":2,"bottles":5}]'::jsonb
  or private.original_deposit_empties(d,sale_row,'[
   {"productId":"a7300000-0000-4000-9000-000000000041","kind":"complete-set","quantity":1,"pockets":0}
  ]') is not null then raise exception 'Split or unverified packaging projected incorrectly'; end if;
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
 perform private.save_owner_depot_deposit_terms(d,4,150,'[
  {"crateTypeId":"a7300000-0000-4000-9000-000000000031","completeAmount":6000,"crateOnlyAmount":1600}
 ]');
 if public.verify_receipt(token) is distinct from checked then
  raise exception 'A later rate change rewrote the original receipt';
 end if;
 if has_function_privilege('anon','private.original_deposit_empties(uuid,uuid,jsonb)','execute') then
  raise exception 'Private receipt projection was made directly callable';
 end if;
end $receipt$;
