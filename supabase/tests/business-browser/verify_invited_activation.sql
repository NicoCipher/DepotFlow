-- Runs inside the disposable two-invite posted-stock fixture transaction.
do $test$
declare
 a uuid:=current_setting('test.depot_a')::uuid;
 b uuid:=current_setting('test.depot_b')::uuid;
 ao uuid:='ab980000-0000-4000-8000-000000000001';
 bo uuid:='ab980000-0000-4000-8000-000000000002';
 token text; receipt jsonb;
begin
 if has_function_privilege('anon','public.activate_invited_depot_after_posted_review(uuid,text)','EXECUTE')
 or not has_function_privilege('authenticated','public.activate_invited_depot_after_posted_review(uuid,text)','EXECUTE')
 then raise exception 'Unexpected activation ACL'; end if;
 perform set_config('request.jwt.claim.sub',ao::text,true);
 token:=public.review_depot_pilot_opening(a)->>'reviewToken';
 perform public.review_depot_pilot_opening(a,gen_random_uuid(),token,true,true);
 update private.business_activation_gate set enabled=true where singleton;
 begin
  perform public.activate_invited_depot_after_posted_review(a,token);
  raise exception 'Default-off rollout allowed activation';
 exception when insufficient_privilege then null; end;
 update private.depot_checkout_rollout set enabled=true where singleton;
 perform set_config('request.jwt.claim.sub',bo::text,true);
 begin
  perform public.activate_invited_depot_after_posted_review(a,token);
  raise exception 'Another owner activated this depot';
 exception when insufficient_privilege then null; end;
 begin
  perform public.activate_invited_depot_after_posted_review(b,token);
  raise exception 'Incomplete opening accepted another review';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',ao::text,true);
 begin
  update private.owner_opening_return_reserve set observed_quantity=observed_quantity+1
  where business_id=a and source_key='complete:nb';
  perform public.activate_invited_depot_after_posted_review(a,token);
  raise exception 'Stale opening review was accepted';
 exception when serialization_failure then null; end;
 receipt:=public.activate_invited_depot_after_posted_review(a,token);
 if not receipt @> '{"activated":true,"replayed":false}'
 or not public.activate_invited_depot_after_posted_review(a,token) @> '{"activated":true,"replayed":true}'
 or not private.lock_full_checkout_pilot(a)
 or public.depot_original_checkout_access(a) is distinct from 'ready'
 or private.lock_full_checkout_pilot(b)
 or (select sum(total_bottles) from public.stock where business_id=a)<>15
 or exists(select 1 from public.sales where business_id in(a,b))
 then raise exception 'Reviewed activation changed stock, wrote sales, or broke eligibility'; end if;
 if exists(select 1 from private.full_checkout_pilot where enabled or business_id is not null)
 then raise exception 'Owner activation changed the pilot'; end if;
 update private.depot_checkout_rollout set enabled=false where singleton;
 if private.lock_full_checkout_pilot(a) or public.depot_original_checkout_access(a) is distinct from 'paused'
 then raise exception 'Paused rollout still accepted invited checkout'; end if;
end $test$;
