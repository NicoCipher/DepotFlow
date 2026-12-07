-- Candidate only. Exact empties can arrive in parts; credit only completed sets.
-- No payment is sent. No public RPC, no swaps inferred, no sales activation.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.deposit_return_intakes (
 business_id uuid not null,
 request_id uuid not null,
 sale_id uuid not null,
 actor_id uuid not null references auth.users(id),
 product_id uuid not null,
 kind text not null check(kind in ('complete-set','bare-crate','loose-bottle')),
 requested_units integer not null check(requested_units>=0),
 released_amount integer not null check(released_amount>=0),
 crate_type_id uuid,
 bottle_type text,
 crates integer not null check(crates>=0),
 bottles integer not null check(bottles>=0),
 crate_audit uuid,
 bottle_audit uuid,
 recorded_at timestamptz not null default clock_timestamp(),
 primary key (business_id,request_id),
 foreign key (business_id,sale_id) references private.sale_deposit_liabilities(business_id,sale_id),
 foreign key (business_id,product_id) references public.products(business_id,id),
 foreign key (business_id,crate_audit) references private.business_empty_crate_counts(business_id,request_id),
 foreign key (business_id,bottle_audit) references private.business_empty_bottle_counts(business_id,request_id),
 check (crates>0 or bottles>0),
 check ((crates>0)=(crate_audit is not null) and (bottles>0)=(bottle_audit is not null))
);
create index deposit_return_intakes_component on private.deposit_return_intakes(business_id,sale_id,product_id,kind);
alter table private.deposit_return_intakes enable row level security;
revoke all on private.deposit_return_intakes from public,anon,authenticated,service_role;

create table private.deposit_return_credits (
 business_id uuid not null,
 request_id uuid not null,
 sale_id uuid not null,
 actor_id uuid not null references auth.users(id),
 product_id uuid not null,
 kind text not null check(kind in ('complete-set','bare-crate','loose-bottle')),
 units integer not null check(units>0),
 amount integer not null check(amount>0),
 crate_type_id uuid,
 bottle_type text,
 crates integer not null check(crates>=0),
 bottles integer not null check(bottles>=0),
 crate_audit uuid,
 bottle_audit uuid,
 created_at timestamptz not null default clock_timestamp(),
 primary key (business_id,request_id),
 foreign key (business_id,request_id) references private.deposit_return_intakes(business_id,request_id),
 foreign key (business_id,sale_id) references private.sale_deposit_liabilities(business_id,sale_id),
 foreign key (business_id,product_id) references public.products(business_id,id),
 foreign key (business_id,crate_audit) references private.business_empty_crate_counts(business_id,request_id),
 foreign key (business_id,bottle_audit) references private.business_empty_bottle_counts(business_id,request_id),
 check ((crates>0)=(crate_audit is not null) and (bottles>0)=(bottle_audit is not null))
);
create index deposit_return_credits_component on private.deposit_return_credits(business_id,sale_id,product_id,kind);
alter table private.deposit_return_credits enable row level security;
revoke all on private.deposit_return_credits from public,anon,authenticated,service_role;

create table private.deposit_return_obligation_context (
 tx bigint not null,
 kind text not null check(kind in ('crate','bottle')),
 business_id uuid not null,
 actor_id uuid not null,
 customer_id uuid not null,
 resource text not null,
 reduction integer not null check(reduction>0),
 primary key(tx,kind)
);
alter table private.deposit_return_obligation_context enable row level security;
revoke all on private.deposit_return_obligation_context from public,anon,authenticated,service_role;

-- A narrow exact-decrement exception. No client-writable session setting can
-- manufacture this proof; it is created and cleaned up by the private writer.
do $guard$
declare
 def text:=pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
 anchor constant text:=$anchor$  if tg_table_schema='public' and tg_table_name='stock_movements' and tg_op='INSERT' then$anchor$;
 prefix constant text:=$prefix$  if tg_table_schema='public' and tg_op='UPDATE' then
    if tg_table_name='crate_obligations' then
     if old.business_id=new.business_id and old.customer_id=new.customer_id
      and old.crate_type_id=new.crate_type_id and old.crate_type is not distinct from new.crate_type
      and new.quantity>=0 and exists(select from private.deposit_return_obligation_context c
       where c.tx=txid_current() and c.kind='crate' and c.actor_id=auth.uid()
       and c.business_id=new.business_id and c.customer_id=new.customer_id
       and c.resource=new.crate_type_id::text and c.reduction=old.quantity-new.quantity) then
      return new;
     end if;
    elsif tg_table_name='bottle_obligations' then
     if old.business_id=new.business_id and old.customer_id=new.customer_id and old.bottle_type=new.bottle_type
      and new.quantity>=0 and exists(select from private.deposit_return_obligation_context c
       where c.tx=txid_current() and c.kind='bottle' and c.actor_id=auth.uid()
       and c.business_id=new.business_id and c.customer_id=new.customer_id
       and c.resource=new.bottle_type and c.reduction=old.quantity-new.quantity) then
      return new;
     end if;
    end if;
  end if;
$prefix$;
begin
 if md5(def) is distinct from 'ec325e121d412cd968a844e65a675711'
   or (length(def)-length(replace(def,anchor,'')))/length(anchor)<>1
 then raise exception 'Obligation write guard changed; review before installing'; end if;
 execute replace(def,anchor,prefix||anchor);
end $guard$;

create function private.accept_exact_deposit_return(
 p_depot uuid,p_sale uuid,p_request uuid,p_product uuid,p_kind text,p_units integer,
 p_crate uuid,p_crates integer,p_bottle text,p_bottles integer
) returns integer language plpgsql volatile security definer set search_path='' as $intake$
declare
 owner_id uuid:=auth.uid(); charge private.sale_deposit_liabilities%rowtype;
 prior private.deposit_return_intakes%rowtype; item jsonb; matches integer;
 customer uuid; used bigint; due_crates integer; due_bottles integer; pockets integer;
 already_crates bigint; already_bottles bigint; release_units integer; charged_units integer;
 value numeric; expected_crate uuid; expected_bottle text; rate jsonb;
 crate_req uuid; bottle_req uuid; old_count integer; found_balance integer;
 day date:=(now() at time zone 'Africa/Lagos')::date;
begin
 if p_request is null or p_sale is null or p_product is null or p_units is null or p_units<0
  or p_kind is null or p_kind not in ('complete-set','bare-crate','loose-bottle')
  or (p_kind<>'complete-set' and p_units=0)
  or p_crates is null or p_crates<0 or p_bottles is null or p_bottles<0
  or (p_crates=0 and p_bottles=0)
 then raise exception 'Check the exact return' using errcode='22023'; end if;
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where m.business_id=p_depot and m.user_id=owner_id and m.status='active' and m.member_kind='owner'
   and b.legacy_singleton is null and b.status='active' for share of m,b;
 if not found then raise exception 'Return unavailable for this depot' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-deposit-return:'||p_depot::text||':'||p_request::text,0));
 select * into prior from private.deposit_return_intakes where business_id=p_depot and request_id=p_request;
 if found then
  if (prior.sale_id,prior.actor_id,prior.product_id,prior.kind,prior.requested_units,prior.crate_type_id,prior.crates,prior.bottle_type,prior.bottles)
   is distinct from (p_sale,owner_id,p_product,p_kind,p_units,p_crate,p_crates,p_bottle,p_bottles)
  then raise exception 'Return retry differs from its original receipt' using errcode='40001'; end if;
  return prior.released_amount;
 end if;
 select * into charge from private.sale_deposit_liabilities
  where business_id=p_depot and sale_id=p_sale for update;
 if not found then raise exception 'Deposit receipt unavailable' using errcode='42501'; end if;
 select customer_id into customer from public.sales where business_id=p_depot and id=p_sale for share;
 perform 1 from public.customers where business_id=p_depot and id=customer for update;
 if not found then raise exception 'Deposit customer unavailable' using errcode='42501'; end if;
 select count(*),(jsonb_agg(x)->0) into matches,item from jsonb_array_elements(charge.components) x
  where x->>'productId'=p_product::text and x->>'kind'=p_kind;
 if matches<>1 then raise exception 'Exact deposit line unavailable' using errcode='22023'; end if;
 select coalesce(sum(units),0) into used from private.deposit_return_credits
  where business_id=p_depot and sale_id=p_sale and product_id=p_product and kind=p_kind;
 charged_units:=(item->>'quantity')::integer;
 pockets:=(item->>'pockets')::integer;
 if p_kind='complete-set' then
  if pockets is null or pockets<1 or pockets>120
   or (p_units>0 and (p_crates<>p_units or p_bottles<>p_units::bigint*pockets))
  then raise exception 'Check the number of matching crates and bottles' using errcode='22023'; end if;
  select coalesce(sum(crates),0),coalesce(sum(bottles),0) into already_crates,already_bottles
   from private.deposit_return_intakes where business_id=p_depot and sale_id=p_sale
    and product_id=p_product and kind=p_kind;
  if already_crates+p_crates>charged_units or already_bottles+p_bottles>charged_units::bigint*pockets
  then raise exception 'Return exceeds the charged quantity' using errcode='22023'; end if;
  -- Components are interchangeable only within this exact charged sale line.
  release_units:=least(already_crates+p_crates,(already_bottles+p_bottles)/pockets)-used;
  due_crates:=p_crates;
  due_bottles:=p_bottles;
 else
  release_units:=p_units;
  due_crates:=case when p_kind='bare-crate' then p_units else 0 end;
  due_bottles:=case when p_kind='loose-bottle' then p_units else 0 end;
 end if;
 if release_units<0 or used+release_units>charged_units
 then raise exception 'Return exceeds the charged quantity' using errcode='22023'; end if;
 value:=release_units::numeric*(item->>'unitAmount')::integer;
 if value<0 or value+(select coalesce(sum(amount::bigint),0) from private.deposit_return_credits
  where business_id=p_depot and sale_id=p_sale)>charge.amount
 then raise exception 'Refund credit exceeds the original deposit' using errcode='22023'; end if;

 expected_crate:=case when due_crates>0 then (item->>'crateTypeId')::uuid end;
 expected_bottle:=case when due_bottles>0 then item->>'bottleType' end;
 if (p_crate,p_crates,p_bottle,p_bottles) is distinct from (expected_crate,due_crates,expected_bottle,due_bottles)
   or (due_crates>0 and expected_crate is null) or (due_bottles>0 and expected_bottle is null)
 then raise exception 'Only the exact charged crate and bottle type qualify here' using errcode='22023'; end if;

 if due_crates>0 then
  select x into rate from private.depot_deposit_term_revisions d cross join lateral jsonb_array_elements(d.crate_terms) x
   where d.business_id=p_depot and d.revision=charge.terms_revision and x->>'crateTypeId'=expected_crate::text;
  perform 1 from public.crate_types t where t.business_id=p_depot and t.id=expected_crate and not t.is_legacy
   and md5(jsonb_build_array(t.pocket_count,t.empty_family,t.variant)::text)=rate->>'physicalIdentity' for share;
  if not found then raise exception 'The charged crate identity changed' using errcode='40001'; end if;
  insert into private.deposit_return_obligation_context values
   (txid_current(),'crate',p_depot,owner_id,customer,expected_crate::text,due_crates);
  update public.crate_obligations o set quantity=o.quantity-due_crates
   where o.business_id=p_depot and o.customer_id=customer and o.crate_type_id=expected_crate
    and o.quantity>=due_crates returning quantity into found_balance;
  if not found then raise exception 'Customer crate balance does not cover this exact return' using errcode='22023'; end if;
  delete from private.deposit_return_obligation_context where tx=txid_current() and kind='crate';
  select quantity into old_count from public.empty_crate_stock s where s.business_id=p_depot
   and s.crate_type_id=expected_crate for update;
  old_count:=coalesce(old_count,0);
  crate_req:=gen_random_uuid();
  perform public.count_business_empty_crates(p_depot,crate_req,expected_crate,old_count+due_crates,old_count,day);
 end if;
 if due_bottles>0 then
  perform 1 from public.products p where p.business_id=p_depot and p.id=p_product
   and p.bottles_returnable and p.bottle_type=expected_bottle for share;
  if not found then raise exception 'The charged bottle identity changed' using errcode='40001'; end if;
  insert into private.deposit_return_obligation_context values
   (txid_current(),'bottle',p_depot,owner_id,customer,expected_bottle,due_bottles);
  update public.bottle_obligations o set quantity=o.quantity-due_bottles
   where o.business_id=p_depot and o.customer_id=customer and o.bottle_type=expected_bottle
    and o.quantity>=due_bottles returning quantity into found_balance;
  if not found then raise exception 'Customer bottle balance does not cover this exact return' using errcode='22023'; end if;
  delete from private.deposit_return_obligation_context where tx=txid_current() and kind='bottle';
  select quantity into old_count from public.empty_bottle_stock s where s.business_id=p_depot
   and s.bottle_type=expected_bottle for update;
  old_count:=coalesce(old_count,0);
  bottle_req:=gen_random_uuid();
  perform public.count_business_empty_bottles(p_depot,bottle_req,expected_bottle,old_count+due_bottles,old_count,day);
 end if;
 insert into private.deposit_return_intakes(business_id,request_id,sale_id,actor_id,product_id,kind,
  requested_units,released_amount,crate_type_id,bottle_type,crates,bottles,crate_audit,bottle_audit)
 values(p_depot,p_request,p_sale,owner_id,p_product,p_kind,p_units,value::integer,
  p_crate,p_bottle,p_crates,p_bottles,crate_req,bottle_req);
 if release_units>0 then
  insert into private.deposit_return_credits(business_id,request_id,sale_id,actor_id,product_id,kind,
   units,amount,crate_type_id,bottle_type,crates,bottles,crate_audit,bottle_audit)
  values(p_depot,p_request,p_sale,owner_id,p_product,p_kind,release_units,value::integer,
   p_crate,p_bottle,p_crates,p_bottles,crate_req,bottle_req);
 end if;
 return value::integer;
end $intake$;
create function private.read_complete_deposit_return_progress(p_depot uuid,p_sale uuid,p_product uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $progress$
declare
 item jsonb; n integer; received_crates bigint; received_bottles bigint; credits bigint;
begin
 if not exists(select from private.business_memberships m join private.businesses b on b.id=m.business_id
  where b.id=p_depot and b.legacy_singleton is null and b.status='active' and m.user_id=auth.uid()
   and m.member_kind='owner' and m.status='active')
 then raise exception 'Return unavailable for this depot' using errcode='42501'; end if;
 select count(*),(jsonb_agg(x)->0) into n,item from private.sale_deposit_liabilities l
   cross join lateral jsonb_array_elements(l.components) x where l.business_id=p_depot and l.sale_id=p_sale
    and x->>'productId'=p_product::text and x->>'kind'='complete-set';
 if n<>1 then return null; end if;
 select coalesce(sum(crates),0),coalesce(sum(bottles),0) into received_crates,received_bottles
  from private.deposit_return_intakes where business_id=p_depot and sale_id=p_sale and product_id=p_product and kind='complete-set';
 select coalesce(sum(amount::bigint),0) into credits from private.deposit_return_credits
  where business_id=p_depot and sale_id=p_sale and product_id=p_product and kind='complete-set';
 return jsonb_build_object('cratesStillOwed',(item->>'quantity')::integer-received_crates,
  'bottlesStillOwed',(item->>'quantity')::bigint*(item->>'pockets')::integer-received_bottles,
  'creditEarned',credits);
end $progress$;
revoke all on function private.read_complete_deposit_return_progress(uuid,uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function private.accept_exact_deposit_return(uuid,uuid,uuid,uuid,text,integer,uuid,integer,text,integer)
 from public,anon,authenticated,service_role;
commit;
