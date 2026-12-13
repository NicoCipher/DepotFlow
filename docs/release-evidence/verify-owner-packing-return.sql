begin;
do $test$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 owner constant text:='a7300000-0000-4000-8000-000000000002';
 other constant text:='a7300000-0000-4000-8000-000000000003';
 sale_request constant uuid:='a7300000-0000-4000-9000-000000000411';
 req constant uuid:='a7300000-0000-4000-9000-000000000581';
 stale constant uuid:='a7300000-0000-4000-9000-000000000582';
 s uuid; t uuid; c uuid; before_stock integer; result jsonb; receipt jsonb;
begin
 select sale_id,customer_id into strict s,c from private.packing_deposit_receipts where business_id=d and request_id=sale_request;
 select crate_type_id into strict t from private.packing_crate_loans where business_id=d and sale_id=s;
 select quantity into strict before_stock from private.packing_bare_crate_stock where business_id=d and crate_type_id=t;
 perform set_config('request.jwt.claim.sub',other,true);
 begin
  perform private.record_owner_packing_return(d,req,s,c,t,1,1);
  raise exception 'Wrong owner returned a crate' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 begin
  perform private.preview_owner_packing_return(d,c,s);
  raise exception 'Wrong owner read the packing return preview' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',owner,true);
 begin
  perform private.preview_owner_packing_return(d,'a7300000-0000-4000-9000-000000000599',s);
  raise exception 'Wrong customer read the packing return preview' using errcode='PT001';
 exception when insufficient_privilege then null; end;
 if jsonb_array_length(private.preview_owner_packing_return(d,c,s))<>1
  or not private.preview_owner_packing_return(d,c,s) @> jsonb_build_array(jsonb_build_object('crateTypeId',t,'outstanding',1))
 then raise exception 'Return preview did not carry the exact crate and outstanding count'; end if;
 receipt:=private.check_packing_checkout(d,sale_request);
 begin
  perform private.record_owner_packing_return(d,stale,s,c,t,1,2);
  raise exception 'Stale review accepted' using errcode='PT001';
 exception when serialization_failure then null; end;
 result:=private.record_owner_packing_return(d,req,s,c,t,1,1);
 if not result @> '{"returned":1,"stillOwed":0,"refundDue":1000}' then
  raise exception 'Wrong physical return or original deposit due: %',result; end if;
 if private.record_owner_packing_return(d,req,s,c,t,1,1) is distinct from result then
  raise exception 'Replay changed the receipt'; end if;
 begin
  perform private.record_owner_packing_return(d,req,s,c,t,1,2);
  raise exception 'Changed replay accepted' using errcode='PT001';
 exception when serialization_failure then null; end;
 begin
  perform private.record_owner_packing_return(d,stale,s,c,t,1,1);
  raise exception 'Returned the same physical crate twice' using errcode='PT001';
 exception when serialization_failure then null; end;
 if private.preview_owner_packing_return(d,c,s) is distinct from '[]'::jsonb
  or has_function_privilege('authenticated','private.preview_owner_packing_return(uuid,uuid,uuid)','execute')
 then raise exception 'Returned crate was still previewed or the function was exposed'; end if;
 if private.check_packing_checkout(d,sale_request) is distinct from receipt
  or (select quantity from private.packing_bare_crate_stock where business_id=d and crate_type_id=t)<>before_stock+1
  or exists(select from private.packing_crate_returns where business_id=d and request_id=stale)
  or has_function_privilege('authenticated','private.record_owner_packing_return(uuid,uuid,uuid,uuid,uuid,integer,integer)','execute')
 then raise exception 'Return stock, receipt or private access changed unexpectedly'; end if;
end;
$test$;
rollback;
