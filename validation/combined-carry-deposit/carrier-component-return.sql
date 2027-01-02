-- Candidate only. Apply after the current deposit agreement, carry and reserve
-- migrations in disposable PostgreSQL. No public endpoint or new grants.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

alter table private.deposit_return_intakes alter column product_id drop not null,
 add column component_key text,
 add column carrier_crate_id uuid generated always as (case when product_id is null then crate_type_id end) stored,
 add constraint deposit_intake_exact_component check (
   (product_id is not null and (component_key is null or component_key='drink:'||product_id::text||':'||kind))
   or (product_id is null and kind='bare-crate' and crate_type_id is not null
       and component_key is not null and component_key='carry:'||crate_type_id::text||':bare-crate'
       and bottles=0 and bottle_type is null and requested_units=crates)),
 add constraint deposit_intake_carrier_fk foreign key (business_id,carrier_crate_id)
   references public.crate_types(business_id,id);
alter table private.deposit_return_credits alter column product_id drop not null,
 add column component_key text,
 add column carrier_crate_id uuid generated always as (case when product_id is null then crate_type_id end) stored,
 add constraint deposit_credit_exact_component check (
   (product_id is not null and (component_key is null or component_key='drink:'||product_id::text||':'||kind))
   or (product_id is null and kind='bare-crate' and crate_type_id is not null
       and component_key is not null and component_key='carry:'||crate_type_id::text||':bare-crate'
       and bottles=0 and bottle_type is null and units=crates)),
 add constraint deposit_credit_carrier_fk foreign key (business_id,carrier_crate_id)
   references public.crate_types(business_id,id);
create index deposit_return_intakes_carrier_component on private.deposit_return_intakes(business_id,sale_id,component_key)
 where product_id is null;
create index deposit_return_credits_carrier_component on private.deposit_return_credits(business_id,sale_id,component_key)
 where product_id is null;

create function private.accept_exact_deposit_component_return(
 p_depot uuid,p_sale uuid,p_request uuid,p_component_key text,p_units integer,
 p_crate uuid,p_crates integer,p_bottle text,p_bottles integer
) returns integer language plpgsql volatile security definer set search_path='' as $intake$
declare
 owner_id uuid:=auth.uid(); charge private.sale_deposit_liabilities%rowtype;
 previous private.deposit_return_intakes%rowtype; item jsonb; matches integer;
 customer uuid; used bigint; charged integer; value numeric; rate jsonb;
 crate_req uuid; old_count integer; found_balance integer; selection jsonb;
 day date:=(now() at time zone 'Africa/Lagos')::date;
begin
 -- Preserve the existing drink writer and legacy refund accounting unchanged.
 if p_component_key ~ '^drink:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(complete-set|bare-crate|loose-bottle)$' then
  return private.accept_exact_deposit_return(p_depot,p_sale,p_request,
   split_part(p_component_key,':',2)::uuid,split_part(p_component_key,':',3),
   p_units,p_crate,p_crates,p_bottle,p_bottles);
 end if;

 if p_depot is null or p_sale is null or p_request is null or p_crate is null
  or p_component_key is distinct from 'carry:'||p_crate::text||':bare-crate'
  or p_units is null or p_units<1 or p_crates is distinct from p_units
  or p_bottle is not null or p_bottles is distinct from 0
 then raise exception 'Check the exact carrier return' using errcode='22023'; end if;
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where m.business_id=p_depot and m.user_id=owner_id and m.status='active' and m.member_kind='owner'
   and b.legacy_singleton is null and b.status='active' for share of m,b;
 if not found then raise exception 'Return unavailable for this depot' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-deposit-return:'||p_depot::text||':'||p_request::text,0));
 select * into previous from private.deposit_return_intakes where business_id=p_depot and request_id=p_request;
 if found then
  if (previous.sale_id,previous.actor_id,previous.product_id,previous.kind,previous.component_key,
      previous.requested_units,previous.crate_type_id,previous.crates,previous.bottle_type,previous.bottles)
   is distinct from (p_sale,owner_id,null::uuid,'bare-crate',p_component_key,p_units,p_crate,p_crates,null::text,0)
  then raise exception 'Return retry differs from its original receipt' using errcode='40001'; end if;
  return previous.released_amount;
 end if;
 select * into charge from private.sale_deposit_liabilities
  where business_id=p_depot and sale_id=p_sale for update;
 if not found then raise exception 'Deposit receipt unavailable' using errcode='42501'; end if;
 select s.customer_id,r.selection into customer,selection from public.sales s
  join private.checkout_bare_crate_receipts r on r.sale_id=s.id and r.business_id=s.business_id
   and r.request_id=s.request_id and r.customer_id=s.customer_id
  where s.business_id=p_depot and s.id=p_sale and s.receipt_status='valid' for share of s,r;
 if not found or private.checkout_bare_crate_receipt_complete(p_sale,selection) is not true
 then raise exception 'Exact carrier sale receipt unavailable' using errcode='40001'; end if;
 perform 1 from public.customers where business_id=p_depot and id=customer for update;
 if not found then raise exception 'Deposit customer unavailable' using errcode='42501'; end if;
 select count(*),(jsonb_agg(x)->0) into matches,item from jsonb_array_elements(charge.components) x
  where x->>'componentKey'=p_component_key;
 if matches<>1 or item->>'origin' is distinct from 'carry-crate'
  or item->>'kind' is distinct from 'bare-crate' or item->>'productId' is not null
  or item->>'crateTypeId' is distinct from p_crate::text or item->>'bottleType' is not null
  or jsonb_typeof(item->'quantity') is distinct from 'number'
  or not (item->>'quantity' ~ '^[1-9][0-9]{0,9}$')
  or jsonb_typeof(item->'unitAmount') is distinct from 'number'
  or not (item->>'unitAmount' ~ '^[1-9][0-9]{0,9}$')
 then raise exception 'Exact carrier deposit component unavailable' using errcode='22023'; end if;
 charged:=(item->>'quantity')::integer;
 if (select count(*) from jsonb_array_elements(selection) x
      where x->>'crateTypeId'=p_crate::text and x->>'quantity'=charged::text
       and x->>'pocketCount'=item->>'pockets')<>1
 then raise exception 'Carrier receipt and deposit component disagree' using errcode='40001'; end if;

 -- Count physical pieces rather than positive-credit rows: custom allocation
 -- may round an early piece to zero, but it still returns the exact carrier.
 select coalesce(sum(requested_units),0) into used from private.deposit_return_intakes
  where business_id=p_depot and sale_id=p_sale and product_id is null and component_key=p_component_key;
 if used+p_units>charged then raise exception 'Return exceeds the charged quantity' using errcode='22023'; end if;
 if item ? 'customAmount' then
  if jsonb_typeof(item->'customAmount') is distinct from 'number'
   or not (item->>'customAmount' ~ '^(0|[1-9][0-9]{0,9})$')
   or (item->>'customAmount')::numeric>charge.amount
  then raise exception 'Invalid saved deposit allocation' using errcode='22023'; end if;
  value:=floor((item->>'customAmount')::numeric*(used+p_units)/charged)
        -floor((item->>'customAmount')::numeric*used/charged);
 else
  value:=p_units::numeric*(item->>'unitAmount')::integer;
 end if;
 if value<0 or value+(select coalesce(sum(amount::bigint),0) from private.deposit_return_credits
    where business_id=p_depot and sale_id=p_sale)>charge.amount
 then raise exception 'Refund credit exceeds the original deposit' using errcode='22023'; end if;

 select x into rate from private.depot_deposit_term_revisions d cross join lateral jsonb_array_elements(d.crate_terms) x
  where d.business_id=p_depot and d.revision=charge.terms_revision and x->>'crateTypeId'=p_crate::text;
 perform 1 from public.crate_types t where t.business_id=p_depot and t.id=p_crate and not t.is_legacy
  and t.pocket_count::text=item->>'pockets'
  and md5(jsonb_build_array(t.pocket_count,t.empty_family,t.variant)::text)=rate->>'physicalIdentity' for share;
 if not found then raise exception 'The charged crate identity changed' using errcode='40001'; end if;
 insert into private.deposit_return_obligation_context values
  (txid_current(),'crate',p_depot,owner_id,customer,p_crate::text,p_units);
 update public.crate_obligations o set quantity=o.quantity-p_units
  where o.business_id=p_depot and o.customer_id=customer and o.crate_type_id=p_crate
   and o.quantity>=p_units returning quantity into found_balance;
 if not found then raise exception 'Customer crate balance does not cover this exact return' using errcode='22023'; end if;
 delete from private.deposit_return_obligation_context where tx=txid_current() and kind='crate';
 select quantity into old_count from public.empty_crate_stock where business_id=p_depot
  and crate_type_id=p_crate for update;
 old_count:=coalesce(old_count,0);
 crate_req:=gen_random_uuid();
 perform public.count_business_empty_crates(p_depot,crate_req,p_crate,old_count+p_units,old_count,day);
 insert into private.deposit_return_intakes(business_id,request_id,sale_id,actor_id,product_id,kind,
  requested_units,released_amount,crate_type_id,bottle_type,crates,bottles,crate_audit,bottle_audit,component_key)
 values(p_depot,p_request,p_sale,owner_id,null,'bare-crate',p_units,value::integer,p_crate,null,p_units,0,crate_req,null,p_component_key);
 if value>0 then
  insert into private.deposit_return_credits(business_id,request_id,sale_id,actor_id,product_id,kind,
   units,amount,crate_type_id,bottle_type,crates,bottles,crate_audit,bottle_audit,component_key)
  values(p_depot,p_request,p_sale,owner_id,null,'bare-crate',p_units,value::integer,p_crate,null,p_units,0,crate_req,null,p_component_key);
 end if;
 return value::integer;
end $intake$;
revoke all on function private.accept_exact_deposit_component_return(uuid,uuid,uuid,text,integer,uuid,integer,text,integer)
 from public,anon,authenticated,service_role;

-- Keep legacy subtraction by exact product/kind; carrier uses exact component
-- key and physical intakes including any zero-credit custom return.
create or replace function private.deposit_reserved_empty_units(
 depot uuid, customer uuid, empty_kind text, empty_type text
) returns bigint language sql stable security invoker set search_path='' as $units$
 select coalesce(sum(greatest(0, (v.piece->>'quantity')::bigint *
   case when empty_kind='bottle' and v.piece->>'kind'='complete-set'
     then (v.piece->>'pockets')::bigint else 1 end -
   (select coalesce(sum(case when empty_kind='crate' then i.crates else i.bottles end)::bigint,0)
    from private.deposit_return_intakes i
    where i.business_id=l.business_id and i.sale_id=l.sale_id
      and i.kind=v.piece->>'kind'
      and ((v.piece->>'origin'='carry-crate' and i.product_id is null
           and i.component_key=v.piece->>'componentKey')
        or (v.piece->>'productId' is not null and i.product_id::text=v.piece->>'productId'))))),0)::bigint
 from private.sale_deposit_liabilities l
 join public.sales s on s.business_id=l.business_id and s.id=l.sale_id
 cross join lateral jsonb_array_elements(l.components) v(piece)
 where l.business_id=depot and s.customer_id=customer and (
   (empty_kind='crate' and v.piece->>'kind' in ('complete-set','bare-crate') and v.piece->>'crateTypeId'=empty_type)
   or (empty_kind='bottle' and v.piece->>'kind' in ('complete-set','loose-bottle') and v.piece->>'bottleType'=empty_type)
 );
$units$;
revoke all on function private.deposit_reserved_empty_units(uuid,uuid,text,text)
 from public,anon,authenticated,service_role;
commit;
