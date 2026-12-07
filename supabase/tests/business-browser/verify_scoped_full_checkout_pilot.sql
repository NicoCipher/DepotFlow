-- Additional pilot scope and privilege checks. All IDs are disposable fixtures.
do $pilot$
declare
 pilot constant uuid:='a7300000-0000-4000-9000-000000000001';
 other constant uuid:='a7300000-0000-4000-9000-000000000002';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other_owner constant text:='a7300000-0000-4000-8000-000000000003';
 req constant uuid:='a7300000-0000-4000-9000-000000000173';
 cust constant uuid:='a7300000-0000-4000-9000-000000000051';
begin
 if (select enabled or business_id is not null from private.full_checkout_pilot where singleton)
 or has_table_privilege('authenticated','private.full_checkout_pilot','UPDATE')
 or has_table_privilege('anon','private.full_checkout_pilot','SELECT')
 or has_table_privilege('service_role','private.full_checkout_pilot','UPDATE')
 or has_function_privilege('authenticated','private.lock_full_checkout_pilot(uuid)','EXECUTE')
 then raise exception 'Pilot must be inactive and app clients cannot manage it'; end if;
 update private.full_checkout_pilot set business_id=pilot,enabled=true where singleton;
 perform set_config('request.jwt.claim.sub',owner,true);
 if public.can_record_business_sale(pilot) is distinct from true
 or public.can_record_business_customer_payment(pilot) is distinct from true then
  raise exception 'Selected owner cannot see both checkout capabilities'; end if;
 perform set_config('request.jwt.claim.sub',other_owner,true);
 if public.can_record_business_sale(pilot) or public.can_record_business_customer_payment(pilot)
 or public.can_record_business_sale(other) or public.can_record_business_customer_payment(other)
 then raise exception 'Another owner got access'; end if;
 begin
  perform public.save_business_sale_v2(other,req,cust,current_date,0,'cash','[]','[]','[]');
  raise exception 'Unselected depot can save a sale';
 exception when insufficient_privilege then
  if sqlerrm <> 'Business sales are not available' then raise; end if;
 end;
 begin
  perform public.record_business_customer_payment(other,req,cust,100,current_date,'cash');
  raise exception 'Unselected depot can save a customer payment';
 exception when insufficient_privilege then
  if sqlerrm <> 'Business customer payments are not available' then raise; end if;
 end;
 perform set_config('request.jwt.claim.sub',owner,true);
 -- Even a broad switch set by mistake cannot open the other depot,
 -- and does not let the pilot continue with ambiguous controls.
 update private.business_sales_gate set enabled=true where singleton;
 if public.can_record_business_sale(pilot) or public.can_record_business_customer_payment(pilot)
 then raise exception 'Pilot did not fail closed when broad sales was enabled'; end if;
 perform set_config('request.jwt.claim.sub',other_owner,true);
 begin
  perform public.save_business_sale_v2(other,req,cust,current_date,0,'cash','[]','[]','[]');
  raise exception 'Broad sales switch opened an unselected depot';
 exception when insufficient_privilege then
  if sqlerrm <> 'Business sales are not available' then raise; end if;
 end;
 update private.business_sales_gate set enabled=false where singleton;
 perform set_config('request.jwt.claim.sub',owner,true);
 update private.business_customer_payment_gate set enabled=true where singleton;
 if public.can_record_business_sale(pilot) or public.can_record_business_customer_payment(pilot)
 then raise exception 'Pilot did not fail closed when broad payments was enabled'; end if;
 update private.business_customer_payment_gate set enabled=false where singleton;
 update private.full_checkout_pilot set enabled=false where singleton;
 begin
  perform public.record_business_customer_payment(pilot,req,cust,100,current_date,'cash');
  raise exception 'A new customer payment was accepted after the pause';
 exception when insufficient_privilege then
  if sqlerrm <> 'Business customer payments are not available' then raise; end if;
 end;
end $pilot$;
