-- Test only: use the isolated fixture's customer and simulate the approved sale gate.
alter table public.customers disable trigger legacy_scope_business_write;
update public.customers set empties_deposit_required=true
 where business_id='a7300000-0000-4000-9000-000000000001' and id='a7300000-0000-4000-9000-000000000051';
alter table public.customers enable trigger legacy_scope_business_write;
create function pg_temp.fail_atomic_deposit() returns trigger language plpgsql as $fail$
begin raise exception 'Forced last write failure' using errcode='23514'; end $fail$;
do $checkout$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 customer constant uuid:='a7300000-0000-4000-9000-000000000051';
 own constant uuid:='a7300000-0000-4000-8000-000000000002';
 wrong constant uuid:='a7300000-0000-4000-8000-000000000003';
 crate constant uuid:='a7300000-0000-4000-9000-000000000031';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 request constant uuid:='a7300000-0000-4000-9000-000000000109'; before_sales bigint; before_deposits bigint;
 stock integer; debt integer; before_moves bigint; before_crates integer; before_bottles integer;
 sale jsonb; recovered jsonb; items jsonb; revision bigint:=4;
begin
 perform set_config('request.jwt.claim.sub',own::text,true);
 select total_bottles into strict stock from public.stock where business_id=d and product_id=product;
 select amount into strict debt from public.money_owed where business_id=d and customer_id=customer;
 select count(*) into before_sales from public.sales where business_id=d;
 select count(*) into before_deposits from private.sale_deposit_liabilities where business_id=d;
 select count(*) into before_moves from public.stock_movements where business_id=d;
 select quantity into strict before_crates from public.crate_obligations where business_id=d and customer_id=customer and crate_type_id=crate;
 select quantity into strict before_bottles from public.bottle_obligations where business_id=d and customer_id=customer and bottle_type='A return bottle';
 items:=jsonb_build_array(jsonb_build_object('productId',product,'quantity',jsonb_build_object('crates',1,'fraction',0,'bottles',0),
  'expected',jsonb_build_object('full',8000,'half',4000,'quarter',2000,'bottle',500,'size',20,'crate',crate,
    'returnable',true,'bottleType','A return bottle','stock',stock),
  'cratesTaken',1,'returnedCrates',0,'returnedBottles',0));
 begin
  perform public.save_business_sale_with_deposit(d,request,customer,current_date,7500,'cash',items,'[]','[]',revision,4500,'transfer');
  raise exception 'Sale was taken while paused';
 exception when insufficient_privilege then null; end;
 update private.business_sales_gate set enabled=true where singleton;
 begin
  perform public.save_business_sale_v2(d,request,customer,current_date,7500,'cash',items,'[]','[]');
  raise exception 'Plain sale bypassed required deposit';
 exception when invalid_parameter_value then
  if sqlerrm<>'Record the refundable deposit with this sale.' then raise; end if;
 end;
 begin
  perform public.save_business_sale_with_deposit(d,request,customer,current_date,7500,'cash',items,'[]','[]',revision,4499,'transfer');
  raise exception 'Wrong amount was accepted';
 exception when invalid_parameter_value then
  if sqlerrm<>'Deposit payment does not match the sale’s verified shortage' then raise; end if;
 end;
 begin
  perform public.save_business_sale_with_deposit(d,request,customer,current_date,7500,'cash',items,'[]','[]',revision-1,4500,'transfer');
  raise exception 'Old rate was accepted';
 exception when serialization_failure then
  if sqlerrm<>'Deposit terms changed. Review the sale again.' then raise; end if;
 end;
 create trigger fail_atomic_deposit before insert on private.sale_deposit_liabilities
  for each row execute function pg_temp.fail_atomic_deposit();
 begin
  perform public.save_business_sale_with_deposit(d,request,customer,current_date,7500,'cash',items,'[]','[]',revision,4500,'transfer');
  raise exception 'Expected a late write failure';
 exception when check_violation then
  if sqlerrm<>'Forced last write failure' then raise; end if;
 end;
 drop trigger fail_atomic_deposit on private.sale_deposit_liabilities;
 if (select count(*) from public.sales where business_id=d)<>before_sales
  or (select count(*) from private.sale_deposit_liabilities where business_id=d)<>before_deposits
  or (select count(*) from public.stock_movements where business_id=d)<>before_moves
  or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock
  or (select amount from public.money_owed where business_id=d and customer_id=customer)<>debt
  or (select quantity from public.crate_obligations where business_id=d and customer_id=customer and crate_type_id=crate)<>before_crates
  or (select quantity from public.bottle_obligations where business_id=d and customer_id=customer and bottle_type='A return bottle')<>before_bottles
  or exists(select from private.deposit_checkout_attempts)
 then raise exception 'Failed checkout left a sale, deposit, stock movement, debt, or obligation behind'; end if;

 sale:=public.save_business_sale_with_deposit(d,request,customer,current_date,7500,'cash',items,'[]','[]',revision,4500,'transfer');
 if not sale @> '{"total":8000,"paid":7500,"owing":500,"deposit":{"amount":4500,"method":"transfer"}}'
  or public.save_business_sale_with_deposit(d,request,customer,current_date,7500,'cash',items,'[]','[]',revision,4500,'transfer') is distinct from sale
  or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock-20
  or (select amount from public.money_owed where business_id=d and customer_id=customer)<>debt+500
  or (select count(*) from private.sale_deposit_liabilities where business_id=d)<>before_deposits+1
  or (select count(*) from public.sales where business_id=d)<>before_sales+1
  or exists(select from private.deposit_checkout_attempts)
 then raise exception 'Checkout or exact retry not atomic: %',sale; end if;
 begin
  perform public.save_business_sale_with_deposit(d,request,customer,current_date,7500,'cash',items,'[]','[]',revision,4500,'cash');
  raise exception 'Changed deposit retry accepted';
 exception when serialization_failure then null; end;
 begin
  perform public.save_business_sale_v2(d,request,customer,current_date,7500,'cash',items,'[]','[]');
  raise exception 'Plain retry hid the saved deposit';
 exception when invalid_parameter_value then
  if sqlerrm<>'This sale includes a refundable deposit. Check its saved receipt.' then raise; end if;
 end;
 update private.business_sales_gate set enabled=false where singleton;
 recovered:=public.check_business_deposit_sale_request(d,request);
 if not recovered @> '{"status":"saved","total":8000,"paid":7500,"owing":500,"deposit":{"amount":4500,"method":"transfer"}}' then
  raise exception 'Saved amounts were not recovered while paused: %',recovered;
 end if;
 perform set_config('request.jwt.claim.sub',wrong::text,true);
 begin
  perform public.check_business_deposit_sale_request(d,request);
  raise exception 'Another owner recovered the sale';
 exception when insufficient_privilege then null; end;
end $checkout$;
