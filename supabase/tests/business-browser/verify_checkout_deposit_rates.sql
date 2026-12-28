do $rates$
declare d constant uuid:='a7300000-0000-4000-9000-000000000001'; quote jsonb;
begin
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
 quote:=public.owner_checkout_deposit_rates(d);
 if not quote @> '{"revision":4,"bottleAmount":100,"packagingChanged":false,"crates":[{"completeAmount":4500,"pockets":20}]}' then
  raise exception 'Checkout did not receive the saved depot rate revision';
 end if;
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
 begin
  perform public.owner_checkout_deposit_rates(d);
  raise exception 'Another owner read this depot rate';
 exception when insufficient_privilege then null; end;
 if has_function_privilege('anon','public.owner_checkout_deposit_rates(uuid)','execute') then
  raise exception 'Signed-out access to deposit prices';
 end if;
end $rates$;
