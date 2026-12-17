-- Rollback-only integration candidate. This precise flow is for a named
-- customer's split sale, with unpaid cash change and one separate empty crate.
-- The production stock guard is deliberately not patched here.
begin;

do $pin$
declare writer text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 hook text:=$a$  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));$a$;
begin
 if (length(writer)-length(replace(writer,hook,'')))/length(hook)<>1
 or position('unpaidCashChange' in writer)=0
 or position('v_sale.request_payload is distinct from v_payload' in writer)=0
 then raise exception 'Review the sale writer before attaching extra crates'; end if;
 execute replace(writer,hook,$extra$  v_payload:=v_payload||coalesce((
   select jsonb_build_object('extraEmptyCrate',jsonb_build_object(
    'crateTypeId',a.crate_type_id,'pocketCount',a.pocket_count,'family',a.empty_family,'quantity',1))
   from private.checkout_extra_crate_attempts a where a.transaction_id=pg_catalog.txid_current()
    and a.business_id=p_business_id and a.request_id=p_request_id
    and a.actor_id=auth.uid() and a.customer_id=p_customer_id
 ),'{}'::jsonb);
$extra$||hook);
end $pin$;

create function public.save_business_sale_with_change_and_extra_crate(
 p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,p_sale_paid integer,
 p_lines jsonb,p_returned_bottles jsonb,p_received_cash integer,p_received_transfer integer,p_change_owed integer,
 p_crate_type_id uuid,p_crate_pockets integer,p_crate_family text,p_reviewed_crate_stock integer
) returns jsonb language plpgsql volatile security definer set search_path='' as $save$
declare actor uuid:=auth.uid(); attempt bigint:=pg_catalog.txid_current(); amount_before integer;
 old_owed integer; result jsonb; issue private.checkout_extra_crate_issues%rowtype;
 crate_name text; intended jsonb;
begin
 if actor is null or p_business_id is null or p_customer_id is null or p_request_id is null
  or private.business_sale_write_allowed(p_business_id,actor) is distinct from true
  or private.lock_empties_settlement_checkout_pilot(p_business_id) is distinct from true
 then raise exception 'This depot cannot issue an empty crate in checkout.' using errcode='42501'; end if;
 if p_crate_type_id is null or p_crate_pockets is null or p_crate_pockets not between 1 and 120
 or nullif(btrim(p_crate_family),'') is null or p_reviewed_crate_stock is null or p_reviewed_crate_stock<1
 or jsonb_typeof(p_lines) is distinct from 'array' or exists (
  select 1 from jsonb_array_elements(p_lines) l
  where coalesce(l->>'cratesTaken',l->'quantity'->>'crates','') <> '0'
 )
 then raise exception 'Review the separate empty crate and the drinks.' using errcode='22023'; end if;
 intended:=jsonb_build_object('crateTypeId',p_crate_type_id,'pocketCount',p_crate_pockets,
  'family',p_crate_family,'quantity',1);

 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));
 select * into issue from private.checkout_extra_crate_issues
  where business_id=p_business_id and request_id=p_request_id;
 if issue.sale_id is not null and row(issue.customer_id,issue.crate_type_id,issue.pocket_count,issue.empty_family,issue.stock_before)
  is distinct from row(p_customer_id,p_crate_type_id,p_crate_pockets,p_crate_family,p_reviewed_crate_stock)
 then raise exception 'The request already has different crate details.' using errcode='22023'; end if;
 if issue.sale_id is null and exists(select 1 from public.sales where business_id=p_business_id and request_id=p_request_id)
 then raise exception 'A saved sale cannot have a crate added later.' using errcode='22023'; end if;

 -- The reviewed stock count is evidence only. The authoritative counter
 -- values are checked after the ordinary writer acquires its sale locks.
 insert into private.checkout_extra_crate_attempts values(
  attempt,p_business_id,p_request_id,p_customer_id,actor,p_crate_type_id,p_crate_pockets,
  p_crate_family,p_reviewed_crate_stock,coalesce(issue.owed_before,0));
 result:=public.save_business_sale_with_unpaid_cash_change(
  p_business_id,p_request_id,p_customer_id,p_business_date,p_sale_paid,
  p_lines,'[]'::jsonb,p_returned_bottles,p_received_cash,p_received_transfer,p_change_owed,true);

 if issue.sale_id is null then
  select t.name into crate_name from public.crate_types t where t.id=p_crate_type_id
   and t.business_id=p_business_id and not t.is_legacy
   and t.empty_family=p_crate_family and t.pocket_count=p_crate_pockets for share;
  if not found then raise exception 'The selected empty crate no longer matches.' using errcode='22023'; end if;
  select e.quantity into amount_before from public.empty_crate_stock e
   where e.business_id=p_business_id and e.crate_type_id=p_crate_type_id for update;
  if amount_before is distinct from p_reviewed_crate_stock then
   raise exception 'Empty crate stock changed. Review the sale again.' using errcode='40001'; end if;
  select o.quantity into old_owed from public.crate_obligations o
   where o.business_id=p_business_id and o.customer_id=p_customer_id and o.crate_type_id=p_crate_type_id for update;
  if old_owed>=2147483647 then
   raise exception 'This crate balance cannot increase.' using errcode='22023'; end if;
  update private.checkout_extra_crate_attempts set owed_before=coalesce(old_owed,0) where transaction_id=attempt;
  insert into private.checkout_extra_crate_issues values(
   (result->>'id')::uuid,p_business_id,p_request_id,p_customer_id,p_crate_type_id,1,p_crate_pockets,
   p_crate_family,amount_before,amount_before-1,coalesce(old_owed,0),coalesce(old_owed,0)+1);
  update public.empty_crate_stock set quantity=quantity-1
   where business_id=p_business_id and crate_type_id=p_crate_type_id and quantity=amount_before;
  if not found then raise exception 'Empty crate stock changed.' using errcode='40001'; end if;
  if old_owed is null then
   insert into public.crate_obligations(customer_id,crate_type_id,crate_type,quantity,business_id)
    values(p_customer_id,p_crate_type_id,crate_name,1,p_business_id);
  else
   update public.crate_obligations set quantity=quantity+1
    where business_id=p_business_id and customer_id=p_customer_id
     and crate_type_id=p_crate_type_id and quantity=old_owed;
   if not found then raise exception 'Customer crate balance changed.' using errcode='40001'; end if;
  end if;
 elsif issue.sale_id is distinct from (result->>'id')::uuid then
  raise exception 'Saved crate issue does not match the recovered sale.' using errcode='40001';
 end if;
 delete from private.checkout_extra_crate_attempts where transaction_id=attempt;
 return result||jsonb_build_object('extraEmptyCrate',intended);
end $save$;
revoke all on function public.save_business_sale_with_change_and_extra_crate(
 uuid,uuid,uuid,date,integer,jsonb,jsonb,integer,integer,integer,uuid,integer,text,integer
) from public,anon,authenticated,service_role;

-- Read both facts through the original owner-scoped recovery path. A failed
-- or paused save must not imply that the physical crate was booked.
create function public.check_business_sale_change_and_extra_crate(p_business_id uuid,p_request_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $recover$
declare status jsonb; wanted jsonb; recorded jsonb;
begin
 status:=public.check_business_sale_unpaid_change(p_business_id,p_request_id);
 if status->>'status' is distinct from 'saved' then return status; end if;
 select s.request_payload->'extraEmptyCrate',
  case when i.sale_id is not null then jsonb_build_object(
   'crateTypeId',i.crate_type_id,'pocketCount',i.pocket_count,'family',i.empty_family,'quantity',i.quantity) end
 into strict wanted,recorded
 from public.sales s left join private.checkout_extra_crate_issues i on s.id=i.sale_id
  and i.business_id=s.business_id and i.request_id=s.request_id and i.customer_id=s.customer_id
 where s.business_id=p_business_id and s.request_id=p_request_id and s.id=(status->>'saleId')::uuid;
 if wanted is distinct from recorded then
  raise exception 'The crate movement does not match the saved request.' using errcode='40001';
 end if;
 return case when recorded is null then status else status||jsonb_build_object('extraEmptyCrate',recorded) end;
end $recover$;
revoke all on function public.check_business_sale_change_and_extra_crate(uuid,uuid)
 from public,anon,authenticated,service_role;
rollback;
