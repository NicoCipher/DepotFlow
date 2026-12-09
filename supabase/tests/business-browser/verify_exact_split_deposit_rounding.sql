-- Synthetic fixture only. Runner installs candidates in a rollback-only transaction.
-- Four bottles are outstanding after the full crate is returned.
alter table public.products disable trigger legacy_scope_business_write;
alter table public.products disable trigger record_product_selling_price;
update public.products set full_crate_price=10300 where id='a7300000-0000-4000-9000-000000000042';
alter table public.products enable trigger legacy_scope_business_write;
alter table public.products enable trigger record_product_selling_price;
update private.exact_checkout_gate set enabled=true where singleton;
update private.business_sales_gate set enabled=true where singleton;
do $exact_split$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 c constant uuid:='a7300000-0000-4000-9000-000000000051';
 p constant uuid:='a7300000-0000-4000-9000-000000000042';
 ct constant uuid:='a7300000-0000-4000-9000-000000000032';
 r constant uuid:='a7300000-0000-4000-9000-000000000234';
 legs constant jsonb:='[{"method":"cash","amount":8000},{"method":"transfer","amount":5740}]';
 crates jsonb:=jsonb_build_array(jsonb_build_object('crateTypeId',ct,'quantity',1));
 bottles constant jsonb:='[{"bottleType":"B return bottle","quantity":12}]';
 stock integer; dep integer; revision bigint; lines jsonb; result jsonb; sale uuid; token uuid; receipt jsonb;
begin
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
 revision:=(public.owner_checkout_deposit_rates(d)->>'revision')::bigint;
 dep:=(public.owner_checkout_deposit_rates(d)->>'bottleAmount')::integer*4;
 select total_bottles into strict stock from public.stock where product_id=p;
 lines:=jsonb_build_array(jsonb_build_object('productId',p,'mode','wholesale','priceVersion','exact-naira10-up-v3','quotedTotalKobo','1374000',
  'quantity',jsonb_build_object('crates',1,'fraction',0,'bottles',4),'cratesTaken',1,'returnedCrates',1,'returnedBottles',12,
  'expected',jsonb_build_object('full',10300,'half',3000,'quarter',1500,'bottle',500,'size',12,'crate',ct,'returnable',true,'bottleType','B return bottle','stock',stock)));
 -- A preview that rounded down must fail before creating a sale or deposit.
 begin
  perform public.save_business_split_sale(d,r,c,current_date,13740,
   jsonb_set(lines,'{0,quotedTotalKobo}','"1373000"'),crates,bottles,legs,revision,dep,'transfer');
  raise exception 'Accepted a stale total';
 exception when invalid_parameter_value then
  if sqlerrm is distinct from 'The sale total changed. Review the sale again.' then raise; end if;
 end;
 if exists (select 1 from public.sales where business_id=d and request_id=r) or
    (select total_bottles from public.stock where product_id=p)<>stock then
  raise exception 'Rejected quote wrote records or changed stock';
 end if;
 result:=public.save_business_split_sale(d,r,c,current_date,13740,lines,crates,bottles,legs,revision,dep,'transfer');
 sale:=(result->>'id')::uuid;
 select verification_token into strict token from public.sales where id=sale;
 receipt:=public.verify_receipt(token);
 if not coalesce(receipt @> '{"total":13740,"amount":13740,"pricing":{"roundingKobo":"667","subtotalKobo":"1373333"},"items":[{"amount":13733.33}],"tenders":[{"method":"cash","amount":8000},{"method":"transfer","amount":5740}]}',false) or (receipt#>>'{refundable_deposit,amount}')::integer is distinct from dep then
  raise notice 'Computed fixture deposit: %',dep;
  raise exception 'Split receipt failed: %',receipt;
 end if;
 if public.save_business_split_sale(d,r,c,current_date,13740,lines,crates,bottles,legs,revision,dep,'transfer') is distinct from result then
  raise exception 'Lost exact split retry';
 end if;
 if (select total_bottles from public.stock where product_id=p)<>stock-16 then raise exception 'Stock moved more than once'; end if;
end
$exact_split$;
