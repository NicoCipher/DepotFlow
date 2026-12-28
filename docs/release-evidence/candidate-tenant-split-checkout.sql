-- Release candidate only. Apply after atomic deposit checkout; no sales gate changes.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.tenant_split_sale_attempts (
 transaction_id bigint primary key,
 business_id uuid not null, request_id uuid not null, actor_id uuid not null,
 tenders jsonb not null check(jsonb_typeof(tenders)='array')
);
alter table private.tenant_split_sale_attempts enable row level security;
revoke all on private.tenant_split_sale_attempts from public,anon,authenticated,service_role;

do $install$
declare
 w text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 ledger text:=pg_get_functiondef('private.assert_sale_tender_complete()'::regprocedure);
 declaration text:='  v_deposit private.deposit_checkout_attempts%rowtype;';
 methods text:=$a$  if (p_paid>0 and (p_payment_method is null or p_payment_method not in ('cash','transfer','pos')))$a$;
 request_lock text:=$a$  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));$a$;
 hook text:='  if v_deposit.transaction_id is not null then';
 legacy_gate text:='  if v_sale.account_receipt is null then';
 anchor text;
begin
 if md5(w)<>'3f3f2dfa847faaf93cc6733719d6c355' or md5(ledger)<>'c128cec8cdf8ba36d5c5cc8ca098e6f5' then
  raise exception 'Sale writer or immutable tender ledger changed; review the split checkout candidate';
 end if;
 foreach anchor in array array[declaration,methods,request_lock,hook] loop
  if (length(w)-length(replace(w,anchor,'')))/length(anchor)<>1 then raise exception 'Expected split checkout anchor missing'; end if;
 end loop;
 if (length(ledger)-length(replace(ledger,legacy_gate,'')))/length(legacy_gate)<>1 then raise exception 'Expected ledger anchor missing'; end if;

 w:=replace(w,declaration,declaration||E'\n  v_split private.tenant_split_sale_attempts%rowtype;');
 w:=replace(w,methods,$b$  select * into v_split from private.tenant_split_sale_attempts t where t.transaction_id=txid_current()
    and t.business_id=p_business_id and t.request_id=p_request_id and t.actor_id=auth.uid();
  if (p_payment_method is not distinct from 'mixed') is distinct from (v_split.transaction_id is not null) then
    raise exception using errcode='22023',message='Choose the approved split checkout path.';
  end if;
  if (p_paid>0 and (p_payment_method is null or p_payment_method not in ('cash','transfer','pos','mixed')))$b$);
 w:=replace(w,request_lock,$b$  if v_split.transaction_id is not null then
    v_payload:=v_payload||jsonb_build_object('splitTenders',v_split.tenders);
  end if;
$b$||request_lock);
 w:=replace(w,hook,$b$  if v_split.transaction_id is not null then
    insert into public.sale_tender_legs(sale_id,method,sale_amount,old_debt_amount,old_debt_payment_id)
      select v_id,x->>'method',(x->>'amount')::integer,0,null from jsonb_array_elements(v_split.tenders) x;
  end if;
$b$||hook);
 execute w;

 -- Tenant split is for THIS sale only. Leave the original shop's account
 -- snapshot, old-debt linkage and deferred transaction checks intact.
 ledger:=replace(ledger,legacy_gate,$b$  if exists(select from private.businesses b where b.id=v_sale.business_id and b.legacy_singleton is null) then
    if v_sale.account_receipt is not null or v_count not between 2 and 3
      or v_paid_sale<>v_sale.paid_amount or v_paid_sale<=0 or v_paid_old<>0
      or exists(select from public.sale_tender_legs l where l.sale_id=v_sale_id and
         (l.old_debt_payment_id is not null or l.sale_amount<=0))
      or (select jsonb_agg(jsonb_build_object('method',l.method,'amount',l.sale_amount) order by l.method)
        from public.sale_tender_legs l where l.sale_id=v_sale_id) is distinct from
        (select s.request_payload->'splitTenders' from public.sales s where s.id=v_sale_id)
    then raise exception using errcode='22023',message='Split payments must match this depot sale only.'; end if;
    return null;
  end if;
$b$||legacy_gate);
 execute ledger;
end $install$;

create function public.save_business_split_sale(
 p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,p_paid numeric,
 p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,p_tenders jsonb,
 p_deposit_revision bigint default null,p_deposit_received integer default null,p_deposit_method text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $split$
declare actor uuid:=auth.uid(); reply jsonb; normalized jsonb; total bigint; has_deposit boolean;
begin
 if p_business_id is null or p_request_id is null or actor is null then
  raise exception 'Owner only' using errcode='42501'; end if;
 if jsonb_typeof(p_tenders) is distinct from 'array' or p_paid is null or p_paid='NaN'::numeric
   or p_paid<=0 or p_paid>2147483647 or p_paid<>trunc(p_paid)
 then raise exception 'Enter two or three valid drink payment amounts' using errcode='22023'; end if;
 if jsonb_array_length(p_tenders) not between 2 and 3 or exists(
  select from jsonb_array_elements(p_tenders) x where jsonb_typeof(x) is distinct from 'object'
   or not (x ?& array['method','amount']) or x-array['method','amount']<>'{}'::jsonb
   or coalesce(x->>'method','') not in ('cash','transfer','pos')
   or jsonb_typeof(x->'amount') is distinct from 'number'
   or coalesce(x->>'amount','') !~ '^[1-9][0-9]{0,9}$')
 then raise exception 'Enter two or three valid drink payment amounts' using errcode='22023'; end if;
 select sum((x->>'amount')::bigint),jsonb_agg(x order by x->>'method')
 into total,normalized from jsonb_array_elements(p_tenders) x;
 if total<>p_paid or exists(select from jsonb_array_elements(p_tenders) x group by x->>'method' having count(*)<>1)
 then raise exception 'Payment amounts must match the drinks payment' using errcode='22023'; end if;

 has_deposit:=p_deposit_revision is not null or p_deposit_received is not null or p_deposit_method is not null;
 set constraints public.sale_tender_complete_on_leg, public.sale_tender_complete_on_mixed_sale deferred;
 insert into private.tenant_split_sale_attempts values(txid_current(),p_business_id,p_request_id,actor,normalized);
 if has_deposit then
  reply:=public.save_business_sale_with_deposit(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,'mixed',
   p_lines,p_returned_crates,p_returned_bottles,p_deposit_revision,p_deposit_received,p_deposit_method);
 else
  reply:=private.save_business_sale_v2(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,'mixed',
   p_lines,p_returned_crates,p_returned_bottles);
 end if;
 set constraints public.sale_tender_complete_on_leg, public.sale_tender_complete_on_mixed_sale immediate;
 delete from private.tenant_split_sale_attempts t where t.transaction_id=txid_current();
 return reply||jsonb_build_object('tenders',normalized);
end $split$;

revoke all on function public.save_business_split_sale(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,jsonb,bigint,integer,text)
 from public,anon,authenticated,service_role;
grant execute on function public.save_business_split_sale(uuid,uuid,uuid,date,numeric,jsonb,jsonb,jsonb,jsonb,bigint,integer,text)
 to authenticated;
commit;
