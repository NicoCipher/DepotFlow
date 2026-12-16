begin;
select set_config('test.receipt_owner',(select user_id::text from private.business_memberships
 where business_id='a7300000-0000-4000-9000-000000000002' and member_kind='owner' and status='active'),true);
select set_config('test.other_receipt_owner',(select user_id::text from private.business_memberships
 where business_id='a7300000-0000-4000-9000-000000000001' and member_kind='owner' and status='active'),true);
-- Seed two signed owners' scopes and a historical receipt entered after today.
with seeds as (
 select gen_random_uuid() as request, day as seq, date '2026-12-01' - day as business_date,
        timestamp '2026-12-02 12:00:00' + day * interval '1 second' as created
 from generate_series(0,32) as day
)
insert into private.stock_deliveries(business_id,request_id,owner_id,received_on,submitted_lines,receipt,created_at)
 select 'a7300000-0000-4000-9000-000000000002',request,current_setting('test.receipt_owner')::uuid,
   business_date,'[]'::jsonb,jsonb_build_object('id',request,'receivedOn',business_date,'total',16850,
   'lines',jsonb_build_array(jsonb_build_object('productId',gen_random_uuid(),'name','Big Ice','crates',1,
      'costPerCrate',16850,'subtotal',16850,'returnable',true,'bottlesPerCrate',12) || case when seq=1 then '{}'::jsonb else '{"fullCratesOut":1}'::jsonb end)),created
 from seeds;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.receipt_owner'),true);
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000002';
 first_page jsonb;
 next_page jsonb;
 tail jsonb;
begin
 first_page:=public.owner_purchase_records(d);
 if jsonb_array_length(first_page)<>31 or first_page#>>'{0,receipt,receivedOn}'<>'2026-12-01'
    or first_page#>>'{0,receipt,lines,0,fullCratesOut}'<>'1'
    or (first_page#>'{1,receipt,lines,0}') ? 'fullCratesOut' then
    raise exception 'History omitted a saved receipt or sorted by entry time instead of purchase date';
 end if;
 tail:=first_page->29;
 next_page:=public.owner_purchase_records(d,null,(tail#>>'{receipt,receivedOn}')::date,
     (tail->>'createdAt')::timestamptz,(tail#>>'{receipt,id}')::uuid);
 if jsonb_array_length(next_page)<>3 or next_page->0 is distinct from first_page->30 then
   raise exception 'Older receipts were skipped or repeated';
 end if;
 if jsonb_array_length(public.owner_purchase_records(d,date '2026-12-01'))<>1 then
   raise exception 'Receipt did not match the saved purchase date';
 end if;
 begin
   perform public.owner_purchase_records(d,null,date '2026-12-01');
   raise exception 'Incomplete cursor accepted';
 exception when invalid_parameter_value then null; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.other_receipt_owner'),true);
 begin
   perform public.owner_purchase_records(d);
   raise exception 'Another depot owner could read receipts';
 exception when insufficient_privilege then null; end;
end
$test$;
reset role;
set local role anon;
do $anon$
begin
 if has_function_privilege(current_user,'public.owner_purchase_records(uuid,date,date,timestamptz,uuid)','execute') then
   raise exception 'Anonymous user has receipt access';
 end if;
end
$anon$;
rollback;
