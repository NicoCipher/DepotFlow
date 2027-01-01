-- Disposable scoped checkout fixture. The deployed release remains unchanged.
do $proof$
declare d constant uuid:='a7300000-0000-4000-9000-000000000001';
 c constant uuid:='a7300000-0000-4000-9000-000000000051';
 own constant uuid:='a7300000-0000-4000-8000-000000000002';
 other constant uuid:='a7300000-0000-4000-8000-000000000003';
 crate constant uuid:='a7300000-0000-4000-9000-000000000031';
 product constant uuid:='a7300000-0000-4000-9000-000000000041';
 a constant jsonb:='{"pricing":"custom","refundPolicy":"per-piece","customAmount":12500}';
 legs constant jsonb:='[{"method":"cash","amount":4000},{"method":"transfer","amount":3500}]';
 mode text; req uuid; exact boolean:=coalesce(current_setting('test.deposit_agreement_exact',true),'false')='true'; rev bigint; stock integer; opening integer;
 items jsonb; reply jsonb; repeated jsonb; rec private.sale_deposit_liabilities%rowtype;
 saved_count bigint; before_count bigint;
begin
 perform set_config('request.jwt.claim.sub',own::text,true);
 -- A sale committed before the agreement column existed must still be
 -- readable/shareable. The original verifier's jsonb_strip_nulls omits the
 -- optional agreement field rather than leaking a null into the old shape.
 declare old_token uuid; old_public jsonb; old_owner jsonb;
 begin
  select verification_token into strict old_token from public.sales where business_id=d
   and request_id='a7300000-0000-4000-9000-000000000109';
  old_public:=public.verify_receipt(old_token)->'refundable_deposit';
  old_owner:=public.check_business_deposit_sale_request(d,'a7300000-0000-4000-9000-000000000109',false)->'deposit';
  if old_public->>'amount' is distinct from '4500' or old_public->>'method' is distinct from 'transfer'
   or old_public ? 'agreement' or old_owner ? 'agreement'
   or old_owner->>'amount' is distinct from old_public->>'amount' or old_owner->>'method' is distinct from old_public->>'method'
  then raise exception 'Legacy receipt no longer has the same original deposit: %, %',old_owner,old_public; end if;
 end;

 update private.business_sales_gate set enabled=false;
 update private.business_customer_payment_gate set enabled=false;
 update private.full_checkout_pilot set enabled=true,business_id=d;
 if exact then update private.exact_checkout_gate set business_id=d,enabled=true,price_version='exact-naira5-per-line-v5' where singleton; end if;
 insert into private.empties_settlement_checkout_pilot(business_id,enabled) values(d,true);
 if not public.owner_deposit_agreement_available(d) then raise exception 'Scoped capability missing'; end if;
 perform set_config('request.jwt.claim.sub',other::text,true);
 if public.owner_deposit_agreement_available(d) then raise exception 'Capability leaked to other owner'; end if;
 perform set_config('request.jwt.claim.sub',own::text,true);
 rev:=(private.owner_depot_deposit_terms(d)->>'revision')::bigint;
 rev:=(private.save_owner_depot_deposit_terms(d,rev,500,jsonb_build_array(jsonb_build_object('crateTypeId',crate,'completeAmount',12500,'crateOnlyAmount',2500)))->>'revision')::bigint;
 -- Previous replay fixtures have consumed the shared synthetic stock.
 -- Replenish only this disposable fixture before testing four new sales.
 alter table public.stock disable trigger legacy_scope_business_write;
 update public.stock set total_bottles=1000 where business_id=d and product_id=product;
 alter table public.stock enable trigger legacy_scope_business_write;
 foreach mode in array array['required','optional','split','previous'] loop
  -- Only fixture terms are edited; in production the owner controls these.
  alter table public.customers disable trigger legacy_scope_business_write;
  update public.customers set empties_deposit_required=(mode<>'optional') where business_id=d and id=c;
  alter table public.customers enable trigger legacy_scope_business_write;
  select total_bottles into strict stock from public.stock where business_id=d and product_id=product;
  select count(*) into before_count from public.sales where business_id=d;
  req:=gen_random_uuid();
  items:=jsonb_build_array(jsonb_build_object('productId',product,'quantity',jsonb_build_object('crates',1,'fraction',0,'bottles',0),
  'expected',jsonb_build_object('full',8000,'half',4000,'quarter',2000,'bottle',500,'size',20,'crate',crate,
    'returnable',true,'bottleType','A return bottle','stock',stock),'cratesTaken',1,'returnedCrates',0,'returnedBottles',0));
  if exact then items:=jsonb_build_array(items->0||'{"mode":"wholesale","priceVersion":"exact-naira5-per-line-v5","quotedTotalKobo":"800000"}'::jsonb); end if;
  opening:=public.owner_checkout_previous_balance(d,c);
  if mode='required' then
   reply:=public.save_business_sale_with_deposit(d,req,c,current_date,7500,'cash',items,'[]','[]',rev,12500,'transfer',a);
   repeated:=public.save_business_sale_with_deposit(d,req,c,current_date,7500,'cash',items,'[]','[]',rev,12500,'transfer',a);
  elsif mode='optional' then
   reply:=public.save_business_sale_with_optional_deposit(d,req,c,current_date,7500,'cash',items,'[]','[]',rev,12500,'transfer',a);
   repeated:=public.save_business_sale_with_optional_deposit(d,req,c,current_date,7500,'cash',items,'[]','[]',rev,12500,'transfer',a);
  elsif mode='split' then
   reply:=public.save_business_split_sale(d,req,c,current_date,7500,items,'[]','[]',legs,rev,12500,'transfer',a);
   repeated:=public.save_business_split_sale(d,req,c,current_date,7500,items,'[]','[]',legs,rev,12500,'transfer',a);
   if reply->'tenders' is distinct from legs then raise exception 'Split tenders changed'; end if;
  else
   if opening<100 then raise exception 'Expected opening debt'; end if;
   reply:=public.save_business_sale_with_previous_balance(d,req,c,current_date,7500,'mixed',items,'[]','[]',opening,100,'pos',legs,rev,12500,'transfer',a);
   repeated:=public.save_business_sale_with_previous_balance(d,req,c,current_date,7500,'mixed',items,'[]','[]',opening,100,'pos',legs,rev,12500,'transfer',a);
   if reply->'account'->>'paidOld' is distinct from '100' then raise exception 'Earlier balance payment changed'; end if;
  end if;
  select * into strict rec from private.sale_deposit_liabilities where business_id=d and request_id=req;
  select count(*) into saved_count from public.sales where business_id=d;
  if rec.agreement is distinct from a or rec.amount<>12500 or rec.optional_checkout is distinct from (mode='optional')
  or reply is distinct from repeated or saved_count<>before_count+1
  or (select total_bottles from public.stock where business_id=d and product_id=product)<>stock-20
  or not rec.components @> '[{"kind":"bare-crate","quantity":1,"unitAmount":2500,"customAmount":2500},{"kind":"loose-bottle","quantity":20,"unitAmount":500,"customAmount":10000}]'
  then raise exception 'Mode % failed save or retry: %',mode,reply; end if;
  declare pub jsonb; receipt_token uuid;
  begin
   select verification_token into strict receipt_token from public.sales where business_id=d and id=rec.sale_id;
   pub:=public.verify_receipt(receipt_token);
   if pub->'refundable_deposit'->'agreement' is distinct from a
    or pub->'refundable_deposit'->>'amount'<>'12500'
    or pub->'refundable_deposit' ?| array['components','actor_id','terms_revision','sale_id','request_id']
   then raise exception 'Public receipt did not preserve only the original agreement: %',pub; end if;
   if coalesce(public.verify_receipt(gen_random_uuid())->'refundable_deposit','null'::jsonb)<>'null'::jsonb
   then raise exception 'Unknown receipt exposes deposit'; end if;
  end;
  update private.full_checkout_pilot set enabled=false where singleton;
  if public.owner_deposit_agreement_available(d) then raise exception 'Paused capability allowed'; end if;
  if not public.check_business_deposit_sale_request(d,req,false) @> jsonb_build_object('status','saved','deposit',jsonb_build_object('agreement',a,'amount',12500,'method','transfer'))
  then raise exception 'Mode % paused recovery lost deposit agreement',mode; end if;
  update private.full_checkout_pilot set enabled=true where singleton;
 end loop;
 -- Exercise the explicit fixed agreement choices too, against saved rates.
 foreach mode in array array['complete-set','per-piece'] loop
  req:=gen_random_uuid();
  select total_bottles into strict stock from public.stock where business_id=d and product_id=product;
  items:=jsonb_set(items,'{0,expected,stock}',to_jsonb(stock));
  declare terms jsonb:=private.owner_depot_deposit_terms(d); rate jsonb; expected integer; fixed jsonb;
  begin
   select x into strict rate from jsonb_array_elements(terms->'crates') x where x->>'crateTypeId'=crate::text;
   expected:=case when mode='complete-set' then (rate->>'completeAmount')::int
     else (rate->>'crateOnlyAmount')::int+20*(terms->>'bottleAmount')::int end;
   fixed:=jsonb_build_object('pricing','fixed','refundPolicy',mode);
   reply:=public.save_business_sale_with_deposit(d,req,c,current_date,7500,'cash',items,'[]','[]',rev,expected,'cash',fixed);
   select * into strict rec from private.sale_deposit_liabilities where business_id=d and request_id=req;
   if (public.verify_receipt((select verification_token from public.sales where business_id=d and id=rec.sale_id))->'refundable_deposit'->'agreement') is distinct from fixed
   then raise exception 'Public receipt lost fixed terms'; end if;
   if rec.agreement is distinct from fixed or rec.amount<>expected or
      jsonb_array_length(rec.components)<>(case when mode='complete-set' then 1 else 2 end) then
      raise exception 'Explicit fixed agreement did not respect saved depot rates'; end if;
  end;
 end loop;
 if exists(select from private.deposit_checkout_attempts) then raise exception 'Deposit context leaked'; end if;
end $proof$;
