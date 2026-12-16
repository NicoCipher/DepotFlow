-- Runs before rolling back verify_walk_in_sale.sql in the disposable replay.
do $test$
declare
  d constant uuid:='a7300000-0000-4000-9000-000000000001';
  actor constant text:='a7300000-0000-4000-8000-000000000002';
  other constant text:='a7300000-0000-4000-8000-000000000003';
  req constant uuid:='a7300000-0000-4000-9000-000000000195';
  req2 constant uuid:='a7300000-0000-4000-9000-000000000196';
  receipt_before jsonb;
  row_before jsonb;
  sale uuid;
  token uuid;
  card uuid;
  existing uuid;
  stock_before jsonb;
begin
  update private.business_customer_registration_gate set enabled=true where singleton;
  update private.business_selection_gate set enabled=true where singleton;
  update private.full_checkout_pilot set enabled=false where singleton;
  select id,verification_token,to_jsonb(s) into strict sale,token,row_before
    from public.sales s where business_id=d and request_id='a7300000-0000-4000-9000-000000000190';
  receipt_before:=public.verify_receipt(token);
  select jsonb_agg(to_jsonb(st) order by product_id) into stock_before from public.stock st where business_id=d;
  perform set_config('request.jwt.claim.sub',actor,true);
  select id into existing from public.customers where business_id=d and archived_at is null limit 1;
  if existing is null then raise exception 'Missing customer fixture'; end if;
  begin
    perform public.attach_walk_in_sale_customer(d,sale,null,req,'Invalid Phone','123');
    raise exception 'Malformed phone accepted';
  exception when invalid_parameter_value then null; end;
  perform set_config('request.jwt.claim.sub',other,true);
  begin
    perform public.attach_walk_in_sale_customer(d,sale,null,req,'Hidden Depot',null);
    raise exception 'Other owner wrote into this depot';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',actor,true);
  -- Verify first-time linking to an existing profile, then roll that
  -- subtransaction back so the same receipt can exercise name-only creation.
  begin
    card:=public.attach_walk_in_sale_customer(d,sale,existing,req2,null,null);
    if card is distinct from existing or not exists(select 1 from public.walk_in_sale_customers where business_id=d and sale_id=sale and customer_id=existing)
    then raise exception 'Existing profile did not link'; end if;
    raise exception using errcode='P7001',message='Restore pre-link state for second path';
  exception when sqlstate 'P7001' then null; end;
  card:=public.attach_walk_in_sale_customer(d,sale,null,req,'Name Only',null);
  if card is null or not exists(select 1 from public.customers
     where business_id=d and id=card and phone is null and name='Name Only')
    or public.attach_walk_in_sale_customer(d,sale,null,req,'  Name Only  ',null) is distinct from card
    or public.attach_walk_in_sale_customer(d,sale,card,req2,null,null) is distinct from card
  then raise exception 'Name-only entry or replay changed unexpectedly'; end if;
  begin
    perform public.attach_walk_in_sale_customer(d,sale,existing,req2,null,null);
    raise exception 'Existing customer link overwritten';
  exception when unique_violation then null; end;
  if row_before is distinct from (select to_jsonb(s) from public.sales s where id=sale)
    or receipt_before is distinct from public.verify_receipt(token)
    or stock_before is distinct from (select jsonb_agg(to_jsonb(st) order by product_id) from public.stock st where business_id=d)
    or exists(select 1 from public.money_owed where business_id=d and customer_id=card)
    or (select count(*) from public.walk_in_sale_customers where business_id=d and sale_id=sale and customer_id=card)<>1
  then raise exception 'Link modified the original sale, receipt, stock, or debt'; end if;
end;
$test$;

set local role authenticated;
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
do $$ begin
  if (select count(sale_id) from public.walk_in_sale_customers)<>1 then
    raise exception 'Owner cannot see the linked sale';
  end if;
end $$;
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
do $$ begin
  if exists(select sale_id from public.walk_in_sale_customers) then
    raise exception 'Another owner can see the linked customer';
  end if;
  if has_table_privilege('authenticated','public.walk_in_sale_customers','INSERT') or
    has_function_privilege('anon','public.attach_walk_in_sale_customer(uuid,uuid,uuid,uuid,text,text)','EXECUTE')
  then raise exception 'Unexpected direct write or anonymous grant'; end if;
end $$;
reset role;
