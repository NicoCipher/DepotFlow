-- The committed atomic checkout fixture provides an original immutable deposit.
do $receipt$
declare
 token uuid; ordinary uuid; checked jsonb; previous jsonb; d constant uuid:='a7300000-0000-4000-9000-000000000001';
begin
 select verification_token into strict token from public.sales where business_id=d and request_id='a7300000-0000-4000-9000-000000000109';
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
  or checked->'refundable_deposit' is distinct from '{"amount":4500,"method":"transfer"}'::jsonb
  or not previous @> '{"kind":"sale","amount":7500,"total":8000,"balance":500}'
  or checked ?| array['business_id','actor_id','request_id','customer_id','components','saleId'] then
  raise exception 'Public receipt totals or visibility changed: %',checked;
 end if;
end $receipt$;
