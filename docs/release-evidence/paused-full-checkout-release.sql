-- Unapplied release rehearsal, not part of the automatic migration chain.
-- Does not select a depot, enable sales, or post stock or payments.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
do $release_gate$
begin
 if not exists(select 1 from private.business_sales_gate where singleton and not enabled for share)
 or not exists(select 1 from private.business_customer_payment_gate where singleton and not enabled for share)
 then raise exception 'Both broad checkout gates must remain OFF'; end if;
end $release_gate$;
-- BEGIN SOURCE: candidate-depot-deposit-terms.sql
-- Private rates only: no checkout, deposit collection, refund, or activation.

set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.depot_deposit_term_revisions (
 business_id uuid not null references private.businesses(id),
 revision bigint not null check(revision>0),
 actor_id uuid not null references auth.users(id),
 bottle_amount integer check(bottle_amount>0),
 crate_terms jsonb not null check(jsonb_typeof(crate_terms)='array'),
 created_at timestamptz not null default clock_timestamp(),
 primary key (business_id,revision)
);
alter table private.depot_deposit_term_revisions enable row level security;
revoke all on private.depot_deposit_term_revisions from public,anon,authenticated,service_role;

create function private.owner_depot_deposit_terms(p_depot uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $read$
declare saved private.depot_deposit_term_revisions%rowtype;
begin
 if not exists(select from private.business_memberships m join private.businesses b on b.id=m.business_id
   where b.id=p_depot and b.legacy_singleton is null and b.status in ('setup','active')
   and m.user_id=auth.uid() and m.status='active' and m.member_kind='owner')
 then raise exception 'Depot terms unavailable' using errcode='42501'; end if;
 select * into saved from private.depot_deposit_term_revisions
  where business_id=p_depot order by revision desc limit 1;
 -- Report rate drift instead of invisibly applying a rate to reconfigured packaging.
 return jsonb_build_object('revision',coalesce(saved.revision,0),'bottleAmount',saved.bottle_amount,
  'crates',coalesce(saved.crate_terms,'[]'::jsonb),
  'packagingChanged',exists(select from jsonb_array_elements(coalesce(saved.crate_terms,'[]')) x
    where not exists(select from public.crate_types t where t.business_id=p_depot
      and t.id=(x->>'crateTypeId')::uuid and not t.is_legacy
      and md5(jsonb_build_array(t.pocket_count,t.empty_family,t.variant)::text)=x->>'physicalIdentity' )));
end $read$;

create function private.save_owner_depot_deposit_terms(
 p_depot uuid,p_expected_revision bigint,p_bottle_amount integer,p_crates jsonb
) returns jsonb language plpgsql volatile security definer set search_path='' as $write$
declare
 actor uuid:=auth.uid(); current_revision bigint; normalized jsonb; row_data jsonb;
 crate_row public.crate_types%rowtype; crate_id uuid; term_count integer;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where b.id=p_depot and b.legacy_singleton is null and b.status in ('setup','active')
   and m.user_id=actor and m.status='active' and m.member_kind='owner' for share of m for update of b;
 if not found then raise exception 'Depot terms unavailable' using errcode='42501'; end if;
 select coalesce(max(revision),0) into current_revision
  from private.depot_deposit_term_revisions where business_id=p_depot;
 if p_expected_revision is distinct from current_revision then
  raise exception 'Deposit rates changed. Reload the current terms.' using errcode='40001';
 end if;
 if (p_bottle_amount is not null and p_bottle_amount<=0) or jsonb_typeof(p_crates) is distinct from 'array'
 then raise exception 'Check the deposit rates' using errcode='22023'; end if;
 term_count:=jsonb_array_length(p_crates);
 if term_count>200 then raise exception 'Too many crate terms' using errcode='22023'; end if;
 normalized:='[]'::jsonb;
 for row_data in select value from jsonb_array_elements(p_crates) order by value->>'crateTypeId' loop
  if jsonb_typeof(row_data) is distinct from 'object'
   or not (row_data ?& array['crateTypeId','completeAmount','crateOnlyAmount'])
   or row_data - array['crateTypeId','completeAmount','crateOnlyAmount'] <> '{}'::jsonb
   or coalesce(row_data->>'crateTypeId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or (row_data->>'completeAmount' is null and row_data->>'crateOnlyAmount' is null)
  then raise exception 'Choose an exact crate type and at least one rate' using errcode='22023'; end if;
  if exists(select from jsonb_each(row_data) p where p.key in ('completeAmount','crateOnlyAmount')
    and jsonb_typeof(p.value)<>'null' and (jsonb_typeof(p.value)<>'number' or p.value::text !~ '^[1-9][0-9]{0,9}$'))
  then raise exception 'Use positive whole naira amounts' using errcode='22023'; end if;
  if (row_data->>'completeAmount')::bigint>2147483647 or (row_data->>'crateOnlyAmount')::bigint>2147483647
  then raise exception 'Deposit amount is too large' using errcode='22023'; end if;
  crate_id:=(row_data->>'crateTypeId')::uuid;
  if normalized @> jsonb_build_array(jsonb_build_object('crateTypeId',crate_id))
  then raise exception 'Duplicate crate deposit rate' using errcode='22023'; end if;
  select * into crate_row from public.crate_types t where t.id=crate_id and t.business_id=p_depot
   and not t.is_legacy and t.pocket_count between 1 and 120 for share;
  if not found then raise exception 'Crate unavailable for this depot' using errcode='22023'; end if;
  normalized:=normalized||jsonb_build_array(row_data||jsonb_build_object('pockets',crate_row.pocket_count,
   'physicalIdentity',md5(jsonb_build_array(crate_row.pocket_count,crate_row.empty_family,crate_row.variant)::text)));
 end loop;
 insert into private.depot_deposit_term_revisions(business_id,revision,actor_id,bottle_amount,crate_terms)
 values(p_depot,current_revision+1,actor,p_bottle_amount,normalized);
 return jsonb_build_object('revision',current_revision+1,'bottleAmount',p_bottle_amount,
  'crates',normalized,'packagingChanged',false);
end $write$;
revoke all on function private.owner_depot_deposit_terms(uuid),
 private.save_owner_depot_deposit_terms(uuid,bigint,integer,jsonb) from public,anon,authenticated,service_role;

-- BEGIN SOURCE: candidate-owner-deposit-price-settings.sql
-- Staged only. Apply after candidate-depot-deposit-terms.sql.
-- Exposes a narrow owner settings surface; does not change any checkout or sales gate.

set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.owner_depot_deposit_price_settings(p_business_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $settings$
declare saved jsonb;
begin
 saved:=private.owner_depot_deposit_terms(p_business_id);
 return saved||jsonb_build_object('availableCrates',coalesce((
  select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'pockets',t.pocket_count,
    'family',t.empty_family,'physicalIdentity',md5(jsonb_build_array(t.pocket_count,t.empty_family,t.variant)::text))
    order by t.name,t.pocket_count,t.id)
  from public.crate_types t where t.business_id=p_business_id and not t.is_legacy
    and t.pocket_count between 1 and 120
 ),'[]'::jsonb));
end $settings$;

create function public.save_depot_deposit_price_setting(
 p_business_id uuid,p_expected_revision bigint,p_kind text,p_crate_type_id uuid,
 p_physical_identity text,p_full_crate_amount integer,p_crate_only_amount integer,p_bottle_amount integer
) returns jsonb language plpgsql volatile security definer set search_path='' as $save$
declare saved jsonb; updated_crates jsonb; bottle_rate integer; fingerprint text; pocket_count integer;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where b.id=p_business_id and b.legacy_singleton is null and b.status in ('setup','active')
  and m.user_id=auth.uid() and m.status='active' and m.member_kind='owner'
  for share of m for update of b;
 if not found then raise exception 'Deposit prices unavailable' using errcode='42501'; end if;

 saved:=private.owner_depot_deposit_terms(p_business_id);
 if p_expected_revision is distinct from (saved->>'revision')::bigint then
   raise exception 'Deposit prices changed' using errcode='40001';
 end if;
 if ((p_full_crate_amount is not null and p_full_crate_amount<=0) or
     (p_crate_only_amount is not null and p_crate_only_amount<=0) or
     (p_bottle_amount is not null and p_bottle_amount<=0)) then
   raise exception 'Use positive whole naira amounts' using errcode='22023';
 end if;
 if p_kind='bottle' and p_crate_type_id is null and p_physical_identity is null
   and p_full_crate_amount is null and p_crate_only_amount is null then
   bottle_rate:=p_bottle_amount;
 elsif p_kind='crate' and p_crate_type_id is not null and p_physical_identity is not null
   and p_bottle_amount is null then
   bottle_rate:=(saved->>'bottleAmount')::integer;
 else raise exception 'Choose one deposit price setting' using errcode='22023'; end if;

 -- Validate and lock just the selected exact identity. Every other term is
 -- carried forward byte-for-byte, including stale fingerprints. The checkout
 -- reader will still reject a stale configuration until each is reviewed.
 if p_kind='crate' then
  select md5(jsonb_build_array(t.pocket_count,t.empty_family,t.variant)::text),t.pocket_count into fingerprint,pocket_count
  from public.crate_types t where t.business_id=p_business_id and t.id=p_crate_type_id
    and not t.is_legacy and t.pocket_count between 1 and 120 for share;
  if not found then raise exception 'Crate unavailable for this depot' using errcode='22023'; end if;
  if p_physical_identity is distinct from fingerprint then
    raise exception 'Packaging changed' using errcode='55000';
  end if;
 end if;

 select coalesce(jsonb_agg(x order by x->>'crateTypeId'),'[]'::jsonb)
 into updated_crates from jsonb_array_elements(saved->'crates') x
  where (x->>'crateTypeId')::uuid is distinct from p_crate_type_id;
 if p_kind='crate' and (p_full_crate_amount is not null or p_crate_only_amount is not null) then
  updated_crates:=updated_crates||jsonb_build_array(jsonb_build_object('crateTypeId',p_crate_type_id,
    'completeAmount',p_full_crate_amount,'crateOnlyAmount',p_crate_only_amount,
    'pockets',pocket_count,'physicalIdentity',fingerprint));
 end if;
 if jsonb_array_length(updated_crates)>200 then raise exception 'Too many crate prices' using errcode='22023'; end if;
 select coalesce(jsonb_agg(x order by x->>'crateTypeId'),'[]'::jsonb)
  into updated_crates from jsonb_array_elements(updated_crates) x;
 if updated_crates=saved->'crates' and bottle_rate is not distinct from (saved->>'bottleAmount')::integer
 then return saved; end if;
 insert into private.depot_deposit_term_revisions(business_id,revision,actor_id,bottle_amount,crate_terms)
 values(p_business_id,p_expected_revision+1,auth.uid(),bottle_rate,updated_crates);
 return private.owner_depot_deposit_terms(p_business_id);
end $save$;

revoke all on function public.owner_depot_deposit_price_settings(uuid),
 public.save_depot_deposit_price_setting(uuid,bigint,text,uuid,text,integer,integer,integer)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_depot_deposit_price_settings(uuid),
 public.save_depot_deposit_price_setting(uuid,bigint,text,uuid,text,integer,integer,integer)
 to authenticated;

-- BEGIN SOURCE: candidate-sale-deposit-liability.sql
-- Candidate only. A charge receipt is a refundable liability, not drink
-- revenue, paid drink amount, old debt collection, or a stock adjustment.
-- No public function and no checkout hook until a follow-on release.

set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.sale_deposit_liabilities (
 business_id uuid not null,
 sale_id uuid not null,
 request_id uuid not null,
 actor_id uuid not null references auth.users(id),
 terms_revision bigint not null,
 amount integer not null check(amount>0),
 payment_method text not null check(payment_method in ('cash','transfer','pos')),
 components jsonb not null check(jsonb_typeof(components)='array'),
 created_at timestamptz not null default clock_timestamp(),
 primary key (business_id,sale_id),
 unique (business_id,request_id),
 foreign key (business_id,sale_id) references public.sales(business_id,id),
 foreign key (business_id,terms_revision) references private.depot_deposit_term_revisions(business_id,revision)
);
alter table private.sale_deposit_liabilities enable row level security;
revoke all on private.sale_deposit_liabilities from public,anon,authenticated,service_role;

create function private.record_sale_deposit_liability(
 p_depot uuid,p_sale uuid,p_request uuid,p_expected_revision bigint,p_received integer,p_method text
) returns integer language plpgsql volatile security definer set search_path='' as $charge$
declare
 actor uuid:=auth.uid(); sale_row public.sales%rowtype;
 existing private.sale_deposit_liabilities%rowtype;
 terms jsonb; sale_line public.sale_items%rowtype; rate jsonb;
 owed_crates integer; owed_bottles integer; complete_sets integer;
 component record; components jsonb:='[]'; total numeric:=0;
 fresh boolean; line_count integer:=0;
begin
 if p_depot is null or p_sale is null or p_request is null or actor is null
   or p_expected_revision is null or p_expected_revision<1
   or p_received is null or p_received<1 or p_method is null or p_method not in ('cash','transfer','pos')
 then raise exception 'Check deposit payment details' using errcode='22023'; end if;
 -- Require the current owner's actual sale transaction context. There is
 -- no way to call this helper from an authenticated client.
 if private.business_sale_write_allowed(p_depot,actor) is distinct from true
  or private.business_sale_context_matches(p_depot,p_request) is distinct from true
 then raise exception 'Deposit checkout unavailable' using errcode='42501'; end if;
 select * into sale_row from public.sales s
  where s.id=p_sale and s.request_id=p_request and s.business_id=p_depot for update;
 if not found then raise exception 'Sale receipt unavailable' using errcode='42501'; end if;
 select * into existing from private.sale_deposit_liabilities d
  where d.business_id=p_depot and d.sale_id=p_sale;
 if found then
  if (existing.request_id,existing.actor_id,existing.terms_revision,existing.amount,existing.payment_method)
     is distinct from (p_request,actor,p_expected_revision,p_received,p_method)
  then raise exception 'The recorded deposit differs from this retry' using errcode='40001'; end if;
  return existing.amount;
 end if;
 -- A first charge never attaches to an earlier plain sale, even with its
 -- original request ID. The sale row must have been created in this transaction.
 select s.xmin::text=(pg_current_xact_id()::text::xid)::text into fresh from public.sales s
   where s.id=p_sale and s.business_id=p_depot;
 if fresh is distinct from true
 then raise exception 'Record the deposit together with the new sale' using errcode='42501'; end if;
 -- Serialize with owner rate edits and then read the current revision.
 perform 1 from private.businesses b where b.id=p_depot and b.status='active' for share;
 if not found then raise exception 'Depot checkout unavailable' using errcode='42501'; end if;
 terms:=private.owner_depot_deposit_terms(p_depot);
 if terms->>'revision' is distinct from p_expected_revision::text
 then raise exception 'Deposit terms changed. Review the sale again.' using errcode='40001'; end if;
 for sale_line in select * from public.sale_items where business_id=p_depot and sale_id=p_sale order by product_id loop
  line_count:=line_count+1;
  owed_crates:=sale_line.crates_out-sale_line.crates_returned;
  owed_bottles:=case when sale_line.bottles_returnable then sale_line.total_bottles-sale_line.bottles_returned else 0 end;
  if owed_crates is null or owed_crates<0 or owed_bottles is null or owed_bottles<0
    or (owed_bottles>0 and nullif(btrim(sale_line.bottle_type),'') is null)
  then raise exception 'The sale’s return counts are not usable' using errcode='22023'; end if;
  rate:=null;
  complete_sets:=0;
  if owed_crates>0 then
   select x into rate from jsonb_array_elements(terms->'crates') x where x->>'crateTypeId'=sale_line.crate_type_id::text;
   if rate is null or rate->>'pockets' is distinct from sale_line.bottles_per_crate::text
   then raise exception 'Set an exact deposit rate for the missing crate' using errcode='22023'; end if;
   -- Price only the exact crate used by this shortage. Hold a shared lock
   -- through the liability write so this identity cannot change mid-charge.
   perform 1 from public.crate_types t where t.id=sale_line.crate_type_id
    and t.business_id=p_depot and not t.is_legacy
    and t.pocket_count=sale_line.bottles_per_crate
    and md5(jsonb_build_array(t.pocket_count,t.empty_family,t.variant)::text)=rate->>'physicalIdentity'
    for share;
   if not found then raise exception 'Deposit crate changed. Review the affected crate.' using errcode='40001'; end if;
   complete_sets:=least(owed_crates,owed_bottles/sale_line.bottles_per_crate);
  end if;
  for component in select * from (values
    ('complete-set',complete_sets,(rate->>'completeAmount')::integer),
    ('bare-crate',owed_crates-complete_sets,(rate->>'crateOnlyAmount')::integer),
    ('loose-bottle',owed_bottles-complete_sets*sale_line.bottles_per_crate,(terms->>'bottleAmount')::integer)
  ) as c(kind,units,unit_amount) where units>0 loop
   if component.unit_amount is null or component.unit_amount<1
   then raise exception 'Set the missing deposit rate before recording payment' using errcode='22023'; end if;
   total:=total+component.units::numeric*component.unit_amount;
   if total>2147483647 then raise exception 'Deposit amount is too large' using errcode='22023'; end if;
   components:=components||jsonb_build_array(jsonb_build_object(
    'productId',sale_line.product_id,'crateTypeId',sale_line.crate_type_id,
    'bottleType',sale_line.bottle_type,'pockets',sale_line.bottles_per_crate,'kind',component.kind,
    'quantity',component.units,'unitAmount',component.unit_amount));
  end loop;
 end loop;
 if line_count=0 or total is distinct from p_received::numeric
 then raise exception 'Deposit payment does not match the sale’s verified shortage' using errcode='22023'; end if;
 insert into private.sale_deposit_liabilities(business_id,sale_id,request_id,actor_id,terms_revision,amount,payment_method,components)
 values(p_depot,p_sale,p_request,actor,p_expected_revision,p_received,p_method,components);
 return p_received;
end $charge$;
revoke all on function private.record_sale_deposit_liability(uuid,uuid,uuid,bigint,integer,text)
 from public,anon,authenticated,service_role;

-- BEGIN SOURCE: candidate-exact-deposit-returns.sql
-- Candidate only. Exact empties can arrive in parts; credit only completed sets.
-- No payment is sent. No public RPC, no swaps inferred, no sales activation.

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

-- BEGIN SOURCE: candidate-deposit-refund-payout.sql
-- Candidate only: record a refund already paid by a depot owner, not an
-- integration that sends money. No public RPC or checkout enablement.

set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.deposit_refund_payout_receipts (
 business_id uuid not null,
 credit_request_id uuid not null,
 payout_request_id uuid not null,
 actor_id uuid not null references auth.users(id),
 amount integer not null check(amount>0),
 method text not null check(method in ('cash','transfer')),
 transfer_reference text,
 recorded_at timestamptz not null default clock_timestamp(),
 primary key (business_id,credit_request_id),
 unique (business_id,payout_request_id),
 foreign key (business_id,credit_request_id) references private.deposit_return_credits(business_id,request_id),
 check ((method='cash' and transfer_reference is null)
    or (method='transfer' and transfer_reference is not null and transfer_reference ~ '^[A-Z0-9][A-Z0-9._/-]{2,79}$'))
);
create unique index deposit_refund_transfer_once
 on private.deposit_refund_payout_receipts(business_id,transfer_reference)
 where transfer_reference is not null;
alter table private.deposit_refund_payout_receipts enable row level security;
revoke all on private.deposit_refund_payout_receipts from public,anon,authenticated,service_role;

create function private.record_owner_deposit_refund_payout(
 p_depot uuid,p_credit uuid,p_request uuid,p_amount integer,p_method text,p_transfer_reference text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $payout$
declare
 actor uuid:=auth.uid();
 credit private.deposit_return_credits%rowtype;
 receipt private.deposit_refund_payout_receipts%rowtype;
 ref text:=nullif(upper(btrim(p_transfer_reference) collate "C"),'');
begin
 -- Deliberately not tied to checkout's sales gate. A customer may already
 -- be owed money even when recording new sales is paused.
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where b.id=p_depot and b.legacy_singleton is null and b.status='active'
   and m.user_id=actor and m.member_kind='owner' and m.status='active' for share of m,b;
 if not found then raise exception 'Depot refund unavailable' using errcode='42501'; end if;
 if p_credit is null or p_request is null or p_amount is null or p_amount<=0
  or p_method is null or p_method not in ('cash','transfer')
  or (p_method='cash' and ref is not null)
  or (p_method='transfer' and (ref is null or ref !~ '^[A-Z0-9][A-Z0-9._/-]{2,79}$'))
 then raise exception 'Enter the refund amount and payment evidence' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-deposit-refund:'||p_depot::text||':'||p_request::text,0));
 select * into receipt from private.deposit_refund_payout_receipts
  where business_id=p_depot and payout_request_id=p_request;
 if found then
  if (receipt.credit_request_id,receipt.actor_id,receipt.amount,receipt.method,receipt.transfer_reference)
     is distinct from (p_credit,actor,p_amount,p_method,ref)
  then raise exception 'The saved refund differs from this retry' using errcode='40001'; end if;
 else
  -- This lock serializes varying request IDs against the same verified credit.
  select * into credit from private.deposit_return_credits
   where business_id=p_depot and request_id=p_credit for update;
  if not found then raise exception 'Verified refund credit unavailable' using errcode='42501'; end if;
  if exists(select from private.deposit_refund_payout_receipts
   where business_id=p_depot and credit_request_id=p_credit)
  then raise exception 'This refund has already been recorded' using errcode='40001'; end if;
  if p_amount is distinct from credit.amount
  then raise exception 'Payment must match the verified refund credit' using errcode='22023'; end if;
  begin
   insert into private.deposit_refund_payout_receipts(business_id,credit_request_id,payout_request_id,
    actor_id,amount,method,transfer_reference) values(p_depot,p_credit,p_request,actor,p_amount,p_method,ref)
   returning * into receipt;
  exception when unique_violation then
   raise exception 'This refund or transfer reference is already recorded' using errcode='40001';
  end;
 end if;
 return jsonb_build_object('state','owner_recorded','creditId',receipt.credit_request_id,
  'payoutId',receipt.payout_request_id,'amount',receipt.amount,'method',receipt.method,'recordedAt',receipt.recorded_at);
end $payout$;
revoke all on function private.record_owner_deposit_refund_payout(uuid,uuid,uuid,integer,text,text)
 from public,anon,authenticated,service_role;

-- BEGIN SOURCE: candidate-owner-deposit-return-receipts.sql
-- Read-only candidate, released only after the deposit ledger stack.

create function public.owner_customer_deposit_returns(p_business_id uuid,p_customer_id uuid,p_offset integer default 0,p_open_only boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $review$
declare customer_name text; result jsonb; page_size constant integer:=30;
begin
 if p_open_only is null or p_offset is null or p_offset<0 or p_offset>100000 then
  raise exception 'Invalid receipt page' using errcode='22023';
 end if;
 select c.name into customer_name from public.customers c
  join private.businesses b on b.id=c.business_id
  join private.business_memberships m on m.business_id=b.id
  where b.id=p_business_id and c.id=p_customer_id and b.legacy_singleton is null
   and b.status='active' and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active';
 if not found then raise exception 'Customer deposits unavailable' using errcode='42501'; end if;
 with page as materialized (
  select s.id sale_id,s.business_date,l.created_at,l.components
   from private.sale_deposit_liabilities l join public.sales s on (s.business_id,s.id)=(l.business_id,l.sale_id)
   where l.business_id=p_business_id and s.customer_id=p_customer_id
    and (not p_open_only or exists(
      select 1 from jsonb_array_elements(l.components) component
      cross join lateral (
        select coalesce(sum(i.crates),0) crates,coalesce(sum(i.bottles),0) bottles
         from private.deposit_return_intakes i where i.business_id=p_business_id and i.sale_id=s.id
           and i.product_id=(component->>'productId')::uuid and i.kind=component->>'kind'
      ) intake
      where (case when component->>'kind' in ('complete-set','bare-crate') then (component->>'quantity')::bigint else 0 end)>intake.crates
         or (case component->>'kind' when 'complete-set' then (component->>'quantity')::bigint*(component->>'pockets')::integer
                when 'loose-bottle' then (component->>'quantity')::bigint else 0 end)>intake.bottles
    ))
   order by s.business_date desc,l.created_at desc,s.id desc limit page_size+1 offset p_offset
 ), visible as (
  select * from page order by business_date desc,created_at desc,sale_id desc limit page_size
 ), rows as (
  select v.sale_id,v.business_date,v.created_at,si.product_id,si.product_name,line->>'kind' kind,
   (line->>'unitAmount')::integer unit_amount,(line->>'quantity')::integer original_units,
   (line->>'pockets')::integer pockets,
   case when line->>'kind' in ('complete-set','bare-crate') then (line->>'quantity')::bigint else 0 end-returns.crates still_crates,
   case line->>'kind' when 'complete-set' then (line->>'quantity')::bigint*(line->>'pockets')::integer
     when 'loose-bottle' then (line->>'quantity')::bigint else 0 end-returns.bottles still_bottles,
   credits.earned,credits.paid
  from visible v cross join lateral jsonb_array_elements(v.components) line
  join public.sale_items si on si.business_id=p_business_id and si.sale_id=v.sale_id and si.product_id=(line->>'productId')::uuid
  cross join lateral (
   select coalesce(sum(i.crates),0)::bigint crates,coalesce(sum(i.bottles),0)::bigint bottles
    from private.deposit_return_intakes i where i.business_id=p_business_id and i.sale_id=v.sale_id
    and i.product_id=si.product_id and i.kind=line->>'kind'
  ) returns
  cross join lateral (
   select coalesce(sum(c.amount),0)::bigint earned,coalesce(sum(p.amount),0)::bigint paid
   from private.deposit_return_credits c
   left join private.deposit_refund_payout_receipts p on (p.business_id,p.credit_request_id)=(c.business_id,c.request_id)
   where c.business_id=p_business_id and c.sale_id=v.sale_id and c.product_id=si.product_id and c.kind=line->>'kind'
  ) credits
 )
 select jsonb_build_object('businessId',p_business_id,'customerId',p_customer_id,'customerName',customer_name,
  'hasMore',(select count(*)>page_size from page),
  'items',coalesce(jsonb_agg(jsonb_build_object('saleId',sale_id,'saleDate',business_date,'productId',product_id,
    'productName',product_name,'kind',kind,'unitAmount',unit_amount,'originalUnits',original_units,
    'pockets',pockets,'cratesStillOwed',still_crates,'bottlesStillOwed',still_bottles,
    'creditEarned',earned,'payoutRecorded',paid)
    order by business_date desc,created_at desc,sale_id desc,product_name,product_id,kind),'[]'::jsonb)) into result from rows where not p_open_only or still_crates>0 or still_bottles>0;
 return result;
end $review$;
revoke all on function public.owner_customer_deposit_returns(uuid,uuid,integer,boolean) from public,anon,authenticated,service_role;
grant execute on function public.owner_customer_deposit_returns(uuid,uuid,integer,boolean) to authenticated;
create function public.can_view_customer_deposit_returns(p_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $available$
 select exists(select 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where b.id=p_business_id and b.legacy_singleton is null and b.status='active'
   and m.user_id=auth.uid() and m.member_kind='owner' and m.status='active');
$available$;
revoke all on function public.can_view_customer_deposit_returns(uuid) from public,anon,authenticated,service_role;
grant execute on function public.can_view_customer_deposit_returns(uuid) to authenticated;

-- BEGIN SOURCE: candidate-record-customer-deposit-return.sql
-- Release candidate only; not part of hosted migrations.

create table private.customer_deposit_return_visits (
 business_id uuid not null, request_id uuid not null, actor_id uuid not null,
 customer_id uuid not null, sale_id uuid not null, product_id uuid not null,
 reviewed_parts jsonb not null, result jsonb not null,
 recorded_at timestamptz not null default now(),
 primary key (business_id,request_id)
);
alter table private.customer_deposit_return_visits enable row level security;
revoke all on private.customer_deposit_return_visits from public,anon,authenticated,service_role;

create function public.record_customer_deposit_return(
 p_business_id uuid,p_customer_id uuid,p_sale_id uuid,p_product_id uuid,p_request_id uuid,p_parts jsonb
) returns jsonb language plpgsql volatile security definer set search_path='' as $visit$
declare
 actor uuid:=auth.uid(); prior private.customer_deposit_return_visits%rowtype;
 charge private.sale_deposit_liabilities%rowtype; part jsonb; item jsonb; v_kind text;
 n integer; crates integer; bottles integer; left_crates bigint; left_bottles bigint;
 returned_crates bigint; returned_bottles bigint; qty integer; pockets integer;
 open_crates bigint:=0; open_bottles bigint:=0; refund bigint:=0; result jsonb;
begin
 if p_customer_id is null or p_sale_id is null or p_product_id is null or p_request_id is null
  or jsonb_typeof(p_parts) is distinct from 'array' then
  raise exception 'Invalid return' using errcode='22023';
 end if;
 n:=jsonb_array_length(p_parts);
 if n not between 1 and 2 then raise exception 'Invalid return' using errcode='22023'; end if;
 if n=2 and (p_parts->0->>'kind',p_parts->1->>'kind') is distinct from ('bare-crate','loose-bottle') then
  raise exception 'Check the matching pieces' using errcode='22023';
 end if;
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where b.id=p_business_id and b.legacy_singleton is null and b.status='active'
   and m.user_id=actor and m.status='active' and m.member_kind='owner' for share of m,b;
 if not found then raise exception 'Return unavailable' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-return-visit:'||p_business_id||':'||p_request_id,0));
 select * into prior from private.customer_deposit_return_visits where business_id=p_business_id and request_id=p_request_id;
 if found then
  if (prior.actor_id,prior.customer_id,prior.sale_id,prior.product_id,prior.reviewed_parts)
   is distinct from (actor,p_customer_id,p_sale_id,p_product_id,p_parts) then
   raise exception 'Return does not match the saved request' using errcode='40001';
  end if;
  return prior.result;
 end if;

 -- All writers of this ledger take the same original sale's liability lock.
 select * into charge from private.sale_deposit_liabilities where business_id=p_business_id and sale_id=p_sale_id for update;
 if not found then raise exception 'Return unavailable' using errcode='42501'; end if;
 perform 1 from public.sales where business_id=p_business_id and id=p_sale_id and customer_id=p_customer_id for share;
 if not found then raise exception 'Return unavailable' using errcode='42501'; end if;

 for part in select * from jsonb_array_elements(p_parts) loop
  v_kind:=part->>'kind';
  if v_kind is null or v_kind not in ('complete-set','bare-crate','loose-bottle')
   or not coalesce((part->>'crates')~'^[0-9]{1,9}$' and (part->>'bottles')~'^[0-9]{1,9}$'
   and (part->>'expectedCrates')~'^[0-9]{1,12}$' and (part->>'expectedBottles')~'^[0-9]{1,12}$',false)
  then raise exception 'Invalid return counts' using errcode='22023'; end if;
  crates:=(part->>'crates')::integer; bottles:=(part->>'bottles')::integer;
  if crates+bottles=0 or (v_kind='bare-crate' and bottles<>0) or (v_kind='loose-bottle' and crates<>0)
  then raise exception 'Check the matching pieces' using errcode='22023'; end if;
  select count(*),jsonb_agg(x)->0 into n,item from jsonb_array_elements(charge.components) x
   where x->>'productId'=p_product_id::text and x->>'kind'=v_kind;
  if n<>1 then raise exception 'Return unavailable' using errcode='42501'; end if;
  qty:=(item->>'quantity')::integer; pockets:=(item->>'pockets')::integer;
  select coalesce(sum(i.crates),0),coalesce(sum(i.bottles),0) into returned_crates,returned_bottles
   from private.deposit_return_intakes i where i.business_id=p_business_id and i.sale_id=p_sale_id
    and i.product_id=p_product_id and i.kind=v_kind;
  left_crates:=(case when v_kind='loose-bottle' then 0 else qty end)-returned_crates;
  left_bottles:=(case v_kind when 'complete-set' then qty::bigint*pockets when 'loose-bottle' then qty else 0 end)-returned_bottles;
  if (left_crates,left_bottles) is distinct from ((part->>'expectedCrates')::bigint,(part->>'expectedBottles')::bigint)
   then raise exception 'The return changed. Check the updated counts.' using errcode='40001'; end if;
  if crates>left_crates or bottles>left_bottles then raise exception 'Too many pieces' using errcode='22023'; end if;
  refund:=refund+private.accept_exact_deposit_return(p_business_id,p_sale_id,gen_random_uuid(),p_product_id,v_kind,
   case v_kind when 'bare-crate' then crates when 'loose-bottle' then bottles else 0 end,
   case when crates>0 then (item->>'crateTypeId')::uuid end,crates,
   case when bottles>0 then item->>'bottleType' end,bottles);
  open_crates:=open_crates+left_crates-crates; open_bottles:=open_bottles+left_bottles-bottles;
 end loop;
 result:=jsonb_build_object('cratesStillOwed',open_crates,'bottlesStillOwed',open_bottles,'refundDue',refund);
 insert into private.customer_deposit_return_visits (business_id,request_id,actor_id,customer_id,sale_id,product_id,reviewed_parts,result)
 values(p_business_id,p_request_id,actor,p_customer_id,p_sale_id,p_product_id,p_parts,result);
 return result;
end $visit$;
revoke all on function public.record_customer_deposit_return(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.record_customer_deposit_return(uuid,uuid,uuid,uuid,uuid,jsonb) to authenticated;
create function public.can_record_customer_deposit_return(p_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $capability$
 select public.can_view_customer_deposit_returns(p_business_id);
$capability$;
revoke all on function public.can_record_customer_deposit_return(uuid) from public,anon,authenticated,service_role;
grant execute on function public.can_record_customer_deposit_return(uuid) to authenticated;

-- BEGIN SOURCE: candidate-owner-record-refund.sql
-- Disposable release candidate. These functions record payments; they cannot send money.

create function public.owner_customer_refunds_due(p_business_id uuid,p_customer_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $due$
declare refunds jsonb;
begin
 if not public.can_view_customer_deposit_returns(p_business_id) or not exists (
   select from public.customers c where c.business_id=p_business_id and c.id=p_customer_id
 ) then raise exception 'Refunds unavailable' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('refundKey',r.request_id,'drink',r.product_name,
  'amount',r.amount,'returnedAt',r.created_at,'crates',r.crates,'bottles',r.bottles)
  order by r.created_at,r.request_id),'[]'::jsonb) into refunds from (
   select c.request_id,i.product_name,c.amount,c.created_at,c.crates,c.bottles
   from private.deposit_return_credits c
   join public.sales s on (s.business_id,s.id)=(c.business_id,c.sale_id)
   join public.sale_items i on (i.business_id,i.sale_id,i.product_id)=(c.business_id,c.sale_id,c.product_id)
   where c.business_id=p_business_id and s.customer_id=p_customer_id
    and not exists(select from private.deposit_refund_payout_receipts p
     where p.business_id=c.business_id and p.credit_request_id=c.request_id)
   order by c.created_at,c.request_id limit 21
  ) r;
 return refunds;
end $due$;
revoke all on function public.owner_customer_refunds_due(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_customer_refunds_due(uuid,uuid) to authenticated;

create function public.record_customer_refund_paid(
 p_business_id uuid,p_customer_id uuid,p_refund_key uuid,p_request_id uuid,p_amount integer,
 p_method text,p_transfer_reference text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $paid$
declare result jsonb; payment private.deposit_refund_payout_receipts%rowtype;
begin
 if not public.can_view_customer_deposit_returns(p_business_id) or not exists (
   select from private.deposit_return_credits c
   join public.sales s on (s.business_id,s.id)=(c.business_id,c.sale_id)
   where c.business_id=p_business_id and c.request_id=p_refund_key and s.customer_id=p_customer_id
 ) then raise exception 'Refund unavailable' using errcode='42501'; end if;
 begin
   result:=private.record_owner_deposit_refund_payout(p_business_id,p_refund_key,p_request_id,p_amount,p_method,p_transfer_reference);
   return jsonb_build_object('state','recorded','amount',result->'amount','method',result->'method');
 exception when serialization_failure then
   -- An exact retry gets its stored result above. A different request can
   -- report an already recorded payment, but cannot add or overwrite one.
   select * into payment from private.deposit_refund_payout_receipts p
    where p.business_id=p_business_id and p.credit_request_id=p_refund_key;
   if found then
    return jsonb_build_object('state','already_recorded','amount',payment.amount,'method',payment.method);
   end if;
   raise;
 end;
end $paid$;
revoke all on function public.record_customer_refund_paid(uuid,uuid,uuid,uuid,integer,text,text) from public,anon,authenticated,service_role;
grant execute on function public.record_customer_refund_paid(uuid,uuid,uuid,uuid,integer,text,text) to authenticated;

-- BEGIN SOURCE: candidate-atomic-deposit-checkout.sql
-- Rehearsal only. Preserve all existing sales gates and never enable a depot.

set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.deposit_checkout_attempts (
 transaction_id bigint primary key, business_id uuid not null, request_id uuid not null,
 actor_id uuid not null, revision bigint not null, amount integer not null,
 method text not null, new_sale_id uuid
);
alter table private.deposit_checkout_attempts enable row level security;
revoke all on private.deposit_checkout_attempts from public,anon,authenticated,service_role;

-- Pin both dependencies. The sale keeps its original pricing, stock, credit,
-- request fence and owner checks; limited hooks add deposit authorization and
-- the atomic ledger write before the existing transaction context is cleared.
do $install$
declare
 writer text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 charge text:=pg_get_functiondef('private.record_sale_deposit_liability(uuid,uuid,uuid,bigint,integer,text)'::regprocedure);
 declaration text:='  v_has_shortage boolean := false;';
 existing_sale text:='    if v_sale.request_payload is distinct from v_payload then';
 shortage text:=$old$  if v_customer.empties_deposit_required and v_has_shortage then
    raise exception using errcode='22023',message='This customer requires an empties deposit. Deposit handling is not enabled for shortages yet.';
  end if;$old$;
 clear_context text:=$old$  perform pg_catalog.set_config('depotflow.business_sale_business_id','',true);$old$;
 fresh text:=$old$ if fresh is distinct from true
 then raise exception 'Record the deposit together with the new sale' using errcode='42501'; end if;$old$;
 anchor text;
begin
 if md5(writer)<>'1e01d49aa0b5c6aa6cc48cf1e775441f' then
  raise exception 'Sales writer changed; review deposit checkout against the new baseline';
 end if;
 foreach anchor in array array[declaration,existing_sale,shortage,clear_context] loop
  if (length(writer)-length(replace(writer,anchor,'')))/length(anchor)<>1 then
   raise exception 'Cannot find the expected deposit checkout hook';
  end if;
 end loop;
 if (length(charge)-length(replace(charge,fresh,'')))/length(fresh)<>1 then
  raise exception 'Cannot find the expected deposit freshness check';
 end if;
 execute replace(charge,fresh,$new$ if fresh is distinct from true and not exists (
  select from private.deposit_checkout_attempts t where t.transaction_id=txid_current()
   and t.business_id=p_depot and t.request_id=p_request and t.actor_id=actor and t.new_sale_id=p_sale
 )
 then raise exception 'Record the deposit together with the new sale' using errcode='42501'; end if;$new$);
 writer:=replace(writer,declaration,declaration||E'\n  v_deposit private.deposit_checkout_attempts%rowtype;');
 writer:=replace(writer,existing_sale,$new$    if exists(select from private.sale_deposit_liabilities l where l.business_id=p_business_id and l.sale_id=v_sale.id)
      and not exists(select from private.deposit_checkout_attempts t where t.transaction_id=txid_current()
       and t.business_id=p_business_id and t.request_id=p_request_id and t.actor_id=auth.uid())
    then raise exception using errcode='22023',message='This sale includes a refundable deposit. Check its saved receipt.'; end if;
$new$||existing_sale);
 writer:=replace(writer,shortage,$new$  select * into v_deposit from private.deposit_checkout_attempts t where t.transaction_id=txid_current()
   and t.business_id=p_business_id and t.request_id=p_request_id and t.actor_id=auth.uid();
  if v_customer.empties_deposit_required and v_has_shortage and v_deposit.transaction_id is null then
    raise exception using errcode='22023',message='Record the refundable deposit with this sale.';
  end if;
  if v_deposit.transaction_id is not null and not (v_customer.empties_deposit_required and v_has_shortage) then
    raise exception using errcode='22023',message='There is no required deposit on this sale.';
  end if;$new$);
 writer:=replace(writer,clear_context,$new$  if v_deposit.transaction_id is not null then
    update private.deposit_checkout_attempts t set new_sale_id=v_id where t.transaction_id=v_deposit.transaction_id;
    perform private.record_sale_deposit_liability(p_business_id,v_id,p_request_id,v_deposit.revision,v_deposit.amount,v_deposit.method);
  end if;
$new$||clear_context);
 execute writer;
end $install$;

create function public.save_business_sale_with_deposit(
 p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,p_paid numeric,p_payment_method text,
 p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,
 p_deposit_revision bigint,p_deposit_received integer,p_deposit_method text
) returns jsonb language plpgsql volatile security definer set search_path='' as $save$
declare reply jsonb; receipt private.sale_deposit_liabilities%rowtype; actor uuid:=auth.uid();
begin
 if p_request_id is null or p_business_id is null or actor is null
  or p_deposit_revision is null or p_deposit_revision<1 or p_deposit_received is null or p_deposit_received<1
  or p_deposit_method is null or p_deposit_method not in ('cash','transfer','pos')
 then raise exception 'Check the deposit payment' using errcode='22023'; end if;
 insert into private.deposit_checkout_attempts values
 (txid_current(),p_business_id,p_request_id,actor,p_deposit_revision,p_deposit_received,p_deposit_method,null);
 reply:=private.save_business_sale_v2(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_payment_method,
  p_lines,p_returned_crates,p_returned_bottles);
 select * into receipt from private.sale_deposit_liabilities l
  where l.business_id=p_business_id and l.sale_id=(reply->>'id')::uuid and l.request_id=p_request_id;
 if not found or (receipt.actor_id,receipt.terms_revision,receipt.amount,receipt.payment_method)
  is distinct from (actor,p_deposit_revision,p_deposit_received,p_deposit_method)
 then raise exception 'This request does not match its saved deposit' using errcode='40001'; end if;
 delete from private.deposit_checkout_attempts t where t.transaction_id=txid_current();
 return reply||jsonb_build_object('deposit',jsonb_build_object('amount',receipt.amount,'method',receipt.payment_method));
end $save$;
revoke all on function public.save_business_sale_with_deposit(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,bigint,integer,text)
 from public,anon,authenticated,service_role;
grant execute on function public.save_business_sale_with_deposit(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,bigint,integer,text)
 to authenticated;

create function public.check_business_deposit_sale_request(p_business_id uuid,p_request_id uuid,p_close boolean default false)
returns jsonb language plpgsql volatile security definer set search_path='' as $check$
declare result jsonb; sale public.sales%rowtype; deposit jsonb;
begin
 result:=public.check_business_sale_request(p_business_id,p_request_id,p_close);
 if result->>'status' is distinct from 'saved' then return result; end if;
 select * into strict sale from public.sales s where s.business_id=p_business_id and s.id=(result->>'saleId')::uuid;
 select jsonb_build_object('amount',l.amount,'method',l.payment_method) into deposit
 from private.sale_deposit_liabilities l where l.business_id=p_business_id and l.sale_id=sale.id;
 return result||jsonb_build_object('total',sale.total_amount,'paid',sale.paid_amount,
  'owing',sale.total_amount-sale.paid_amount,'deposit',deposit);
end $check$;
revoke all on function public.check_business_deposit_sale_request(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.check_business_deposit_sale_request(uuid,uuid,boolean) to authenticated;

-- BEGIN SOURCE: candidate-checkout-deposit-rates.sql
-- Checkout reads a depot's own rate revision, not the legacy shop's prices.

create function public.owner_checkout_deposit_rates(p_business_id uuid)
returns jsonb language sql stable security definer set search_path='' as $rates$
 with saved as materialized (select private.owner_depot_deposit_terms(p_business_id) as rates),
 crate_rates as (
  select x,exists(select from public.crate_types t where t.business_id=p_business_id
    and t.id=(x->>'crateTypeId')::uuid and not t.is_legacy and t.pocket_count between 1 and 120
    and md5(jsonb_build_array(t.pocket_count,t.empty_family,t.variant)::text)=x->>'physicalIdentity') as is_current
  from saved cross join lateral jsonb_array_elements(saved.rates->'crates') x
 )
 select jsonb_build_object(
   'revision',saved.rates->'revision','bottleAmount',saved.rates->'bottleAmount',
   'crates',coalesce((select jsonb_agg(x-'physicalIdentity' order by x->>'crateTypeId') from crate_rates where is_current),'[]'::jsonb),
   'staleCrateIds',coalesce((select jsonb_agg(x->>'crateTypeId' order by x->>'crateTypeId') from crate_rates where not is_current),'[]'::jsonb),
   'packagingChanged',exists(select from crate_rates where not is_current)
 ) from saved;
$rates$;
revoke all on function public.owner_checkout_deposit_rates(uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_checkout_deposit_rates(uuid) to authenticated;

-- BEGIN SOURCE: candidate-verify-deposit-receipt.sql
-- Release candidate only: verify the amount and method of the original
-- refundable deposit using the existing receipt token. No customer ledger.

set local lock_timeout='5s';
set local statement_timeout='60s';
-- Project only sale-time display facts, never the component record or identifiers.
create function private.original_deposit_empties(p_business uuid,p_sale uuid,p_components jsonb)
returns jsonb language sql stable security definer set search_path='' as $empties$
 with entries as (
   select line->>'productId' as product, line->>'kind' as kind,
     case when line->>'quantity' ~ '^[1-9][0-9]{0,9}$' then (line->>'quantity')::bigint end as units,
     case when line->>'pockets' ~ '^[1-9][0-9]{0,2}$' then (line->>'pockets')::integer end as pockets
   from jsonb_array_elements(p_components) line
 ), resolved as (
   select e.*,i.product_name from entries e
   left join public.sale_items i on i.business_id=p_business and i.sale_id=p_sale and i.product_id::text=e.product
 ), item_totals as (
   select product, product_name,
    sum(case when kind in ('complete-set','bare-crate') then units else 0 end) crates,
    sum(case when kind='complete-set' then units*pockets when kind='loose-bottle' then units else 0 end) bottles
   from resolved group by product,product_name
 )
 select case when (select count(*) from resolved) between 1 and 300
  and not exists(select from resolved where units is null or units>2147483647 or kind is null
   or kind not in ('complete-set','bare-crate','loose-bottle') or nullif(btrim(product_name),'') is null
   or (kind='complete-set' and (pockets is null or pockets not between 1 and 120)))
  and not exists(select from resolved group by product,kind having count(*)<>1)
 then (select jsonb_agg(jsonb_build_object('drink',product_name,'crates',crates,'bottles',bottles)
       order by product_name,product) from item_totals)
 end;
$empties$;
revoke all on function private.original_deposit_empties(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
do $install$
declare
 definition text:=pg_get_functiondef('public.verify_receipt(uuid)'::regprocedure);
 anchor text:=$anchor$    'account', s.account_receipt,$anchor$;
begin
 if md5(definition)<>'53f2f7d10b24528cc9ea011ffed952df'
   or (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
  raise exception 'Receipt verifier changed; review the deposit disclosure before installing';
 end if;
 execute replace(definition,anchor,anchor||$addition$
    'refundable_deposit', (select jsonb_strip_nulls(jsonb_build_object('amount',l.amount,'method',l.payment_method,
      'original_empties',private.original_deposit_empties(l.business_id,l.sale_id,l.components)))
      from private.sale_deposit_liabilities l where l.business_id=s.business_id and l.sale_id=s.id),$addition$);
end $install$;

-- BEGIN SOURCE: candidate-tenant-split-checkout.sql
-- Release candidate only. Apply after atomic deposit checkout; no sales gate changes.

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

-- BEGIN SOURCE: candidate-tenant-checkout-previous-balance.sql
-- Inert checkout-stack candidate. Preserves both existing sales and customer
-- payment gates. All captured amounts are for already-received funds.

set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.tenant_checkout_previous_balance_attempts (
 tx bigint primary key, business_id uuid not null, request_id uuid not null,
 actor_id uuid not null, opening integer not null check(opening>0),
 amount integer not null check(amount>0 and amount<=opening),
 method text not null check(method in('cash','transfer','pos'))
);
alter table private.tenant_checkout_previous_balance_attempts enable row level security;
revoke all on private.tenant_checkout_previous_balance_attempts from public,anon,authenticated,service_role;

do $install$
declare
 w text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 ledger text:=pg_get_functiondef('private.assert_sale_tender_complete()'::regprocedure);
 recovery text:=pg_get_functiondef('public.check_business_deposit_sale_request(uuid,uuid,boolean)'::regprocedure);
 decl text:='  v_split private.tenant_split_sale_attempts%rowtype;';
 request_lock text:=$a$  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||p_request_id::text,0));$a$;
 payload text:='    if v_sale.request_payload is distinct from v_payload then';
 customer_lock text:='  select * into v_customer from public.customers where id=p_customer_id and business_id=p_business_id for update;';
 context_start text:=$a$  perform pg_catalog.set_config('depotflow.business_sale_business_id',p_business_id::text,true);$a$;
 sale_insert text:=$a$  insert into public.sales(business_id,customer_id,total_amount,paid_amount,business_date,request_id,request_payload,payment_method)
    values(p_business_id,p_customer_id,v_total,p_paid::integer,p_business_date,p_request_id,v_payload,p_payment_method) returning id into v_id;$a$;
 tenant_ledger text:='    if v_sale.account_receipt is not null or v_count not between 2 and 3';
 account_recovery text:=$a$'owing',sale.total_amount-sale.paid_amount,'deposit',deposit);$a$;
 anchor text;
begin
 if md5(w)<>'a1ee85c68ceb99fab0b1fcf8c054fe33' or md5(ledger)<>'665c0b3409eaf4d26dd004584b41e139' or md5(recovery)<>'23a5d88ccbe0475d0f95c4093334f0ec' then
  raise exception 'Sale, tender or recovery writer changed; review previous-balance checkout';
 end if;
 foreach anchor in array array[decl,request_lock,payload,customer_lock,context_start,sale_insert] loop
  if (length(w)-length(replace(w,anchor,'')))/length(anchor)<>1 then raise exception 'Expected previous balance checkout anchor missing'; end if;
 end loop;
 if (length(ledger)-length(replace(ledger,tenant_ledger,'')))/length(tenant_ledger)<>1
  or (length(recovery)-length(replace(recovery,account_recovery,'')))/length(account_recovery)<>1
 then raise exception 'Expected prior-balance tender or recovery anchor missing'; end if;

 w:=replace(w,decl,decl||E'\n  v_previous private.tenant_checkout_previous_balance_attempts%rowtype;\n  v_payment_request uuid; v_payment jsonb; v_account jsonb; v_opening integer;');
 w:=replace(w,request_lock,$b$  select * into v_previous from private.tenant_checkout_previous_balance_attempts a
  where a.tx=txid_current() and a.business_id=p_business_id and a.request_id=p_request_id and a.actor_id=auth.uid();
  if v_previous.tx is not null then
    v_payment_request:=md5('depotflow:tenant-checkout-previous-balance:'||p_request_id::text)::uuid;
    v_payload:=v_payload||jsonb_build_object('previousBalance',jsonb_build_object(
      'opening',v_previous.opening,'amount',v_previous.amount,'method',v_previous.method));
  end if;
$b$||request_lock);
 w:=replace(w,payload,$b$    if v_previous.tx is not null and not exists(select from private.business_customer_payment_gate g where g.enabled=true for share)
    then raise exception 'Previous-balance payments are not available' using errcode='42501'; end if;
$b$||payload);
 w:=replace(w,customer_lock,$b$  if v_previous.tx is not null then
    perform 1 from private.business_customer_payment_gate g where g.enabled=true for share;
    if not found then raise exception 'Previous-balance payments are not available' using errcode='42501'; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||':'||v_payment_request::text,0));
  end if;
$b$||customer_lock);
 w:=replace(w,context_start,$b$  if v_previous.tx is not null then
    select coalesce((select m.amount from public.money_owed m where m.business_id=p_business_id
      and m.customer_id=p_customer_id),0) into v_opening;
    if v_previous.opening is distinct from v_opening then
      raise exception 'Previous balance changed. Review this sale again.' using errcode='40001';
    end if;
    if v_opening::bigint+v_total>2147483647 or v_previous.amount::bigint+p_paid>2147483647 then
      raise exception 'Combined account amount is too large' using errcode='22023';
    end if;
    -- Same scoped payment RPC used by the Customers screen. It records the
    -- payment and reduces older debt before today's sale increases the balance.
    v_payment:=public.record_business_customer_payment(p_business_id,v_payment_request,p_customer_id,
      v_previous.amount,p_business_date,v_previous.method);
    if v_payment->>'savedReplay' is distinct from 'false' or nullif(v_payment->>'receiptNumber','') is null
      or (v_payment->>'owing')::integer is distinct from v_opening-v_previous.amount
    then raise exception 'Previous-balance payment could not be matched to this checkout' using errcode='40001'; end if;
    v_account:=jsonb_build_object('bd',v_opening,'saleTotal',v_total,'paidSale',p_paid::integer,
      'paidOld',v_previous.amount,'collected',p_paid::integer+v_previous.amount,
      'cd',v_opening-v_previous.amount+v_total-p_paid::integer,
      'debtPaymentReference',v_payment->>'receiptNumber','oldDebtMethod',v_previous.method);
  end if;
$b$||context_start);
 w:=replace(w,sale_insert,$b$  insert into public.sales(business_id,customer_id,total_amount,paid_amount,business_date,request_id,request_payload,payment_method,account_receipt)
    values(p_business_id,p_customer_id,v_total,p_paid::integer,p_business_date,p_request_id,v_payload,p_payment_method,v_account) returning id into v_id;$b$);
 execute w;

 -- An account snapshot no longer means that old debt was part of the split
 -- tender. Its payment is a separate receipt, and today's tender legs stay
 -- independently validated against the frozen allocation.
 execute replace(ledger,tenant_ledger,$b$    if (v_sale.account_receipt is not null and not exists(
       select from public.sales s join public.customer_payments p on p.business_id=s.business_id
       and p.customer_id=s.customer_id and p.receipt_number=s.account_receipt->>'debtPaymentReference'
       and p.request_id=md5('depotflow:tenant-checkout-previous-balance:'||s.request_id::text)::uuid
       and p.amount=(s.account_receipt->>'paidOld')::int and p.method=s.account_receipt->>'oldDebtMethod'
       where s.id=v_sale_id and s.account_receipt->>'paidSale'=s.paid_amount::text
       and s.account_receipt->>'saleTotal'=s.total_amount::text))
      or v_count not between 2 and 3$b$);
 execute replace(recovery,account_recovery,$b$'owing',sale.total_amount-sale.paid_amount,'deposit',deposit,'account',sale.account_receipt);$b$);
end $install$;

-- The capability check takes a row lock. A STABLE RPC would make
-- PostgREST run its POST in a read-only transaction and reject the lock.
create function public.owner_checkout_previous_balance(p_business_id uuid,p_customer_id uuid)
returns integer language plpgsql volatile security definer set search_path='' as $read$
declare opening integer;
begin
 if public.can_record_business_customer_payment(p_business_id) is distinct from true
  or not exists(select from public.customers c where c.business_id=p_business_id and c.id=p_customer_id and c.archived_at is null)
 then raise exception 'Previous-balance payments are not available' using errcode='42501'; end if;
 select m.amount into opening from public.money_owed m where m.business_id=p_business_id and m.customer_id=p_customer_id;
 return coalesce(opening,0);
end $read$;

create function public.save_business_sale_with_previous_balance(
 p_business_id uuid,p_request_id uuid,p_customer_id uuid,p_business_date date,
 p_paid numeric,p_payment_method text,p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,
 p_opening integer,p_old_amount integer,p_old_method text,p_tenders jsonb default null,
 p_deposit_revision bigint default null,p_deposit_received integer default null,p_deposit_method text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $save$
declare reply jsonb; snapshot jsonb; actor uuid:=auth.uid();
begin
 if p_business_id is null or p_request_id is null or actor is null then
  raise exception 'Owner only' using errcode='42501'; end if;
 if p_opening is null or p_old_amount is null or p_old_amount<=0 or p_old_amount>p_opening
   or coalesce(p_old_method,'') not in('cash','transfer','pos') or p_payment_method is null
   or (p_payment_method='mixed') is distinct from (p_tenders is not null)
 then raise exception 'Check the reviewed previous-balance payment' using errcode='22023'; end if;
 insert into private.tenant_checkout_previous_balance_attempts values(txid_current(),p_business_id,p_request_id,actor,p_opening,p_old_amount,p_old_method);
 if p_tenders is not null then
   reply:=public.save_business_split_sale(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_lines,
    p_returned_crates,p_returned_bottles,p_tenders,p_deposit_revision,p_deposit_received,p_deposit_method);
 elsif p_deposit_received is not null or p_deposit_revision is not null or p_deposit_method is not null then
   reply:=public.save_business_sale_with_deposit(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_payment_method,
    p_lines,p_returned_crates,p_returned_bottles,p_deposit_revision,p_deposit_received,p_deposit_method);
 else
   reply:=private.save_business_sale_v2(p_business_id,p_request_id,p_customer_id,p_business_date,p_paid,p_payment_method,p_lines,p_returned_crates,p_returned_bottles);
 end if;
 select s.account_receipt into strict snapshot from public.sales s
  where s.business_id=p_business_id and s.id=(reply->>'id')::uuid and s.request_id=p_request_id;
 if snapshot is null or snapshot->>'paidOld' is distinct from p_old_amount::text
  or snapshot->>'bd' is distinct from p_opening::text or snapshot->>'oldDebtMethod' is distinct from p_old_method
 then raise exception 'Saved account receipt does not match the reviewed payment' using errcode='40001'; end if;
 delete from private.tenant_checkout_previous_balance_attempts a where a.tx=txid_current();
 return reply||jsonb_build_object('account',snapshot);
end $save$;

revoke all on function public.owner_checkout_previous_balance(uuid,uuid),
 public.save_business_sale_with_previous_balance(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,integer,integer,text,jsonb,bigint,integer,text)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_checkout_previous_balance(uuid,uuid),
 public.save_business_sale_with_previous_balance(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,integer,integer,text,jsonb,bigint,integer,text)
 to authenticated;

-- BEGIN SOURCE: candidate-scoped-full-checkout-pilot.sql
-- Review candidate, not a migration. Install only after the full checkout stack.
-- Creates no active pilot. Both broad tenant gates must remain OFF.

set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.full_checkout_pilot (
 singleton boolean primary key default true check (singleton),
 business_id uuid references private.businesses(id) on delete restrict,
 enabled boolean not null default false,
 check (not enabled or business_id is not null)
);
alter table private.full_checkout_pilot enable row level security;
revoke all on private.full_checkout_pilot from public, anon, authenticated, service_role;
insert into private.full_checkout_pilot(singleton) values (true);

create function private.full_checkout_pilot_allowed(p_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $allowed$
 select exists(select 1 from private.full_checkout_pilot
   where singleton and enabled and business_id=p_business_id)
   and exists(select 1 from private.business_sales_gate where singleton and not enabled)
   and exists(select 1 from private.business_customer_payment_gate where singleton and not enabled);
$allowed$;
revoke all on function private.full_checkout_pilot_allowed(uuid) from public, anon, authenticated, service_role;

-- Hold all three rows until commit. A pause waits for any in-flight transaction
-- and blocks any fresh write after it commits. Read-only recovery takes no pilot lock.
create function private.lock_full_checkout_pilot(p_business_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $lock$
begin
 perform 1 from private.business_sales_gate where singleton and not enabled for share;
 if not found then return false; end if;
 perform 1 from private.business_customer_payment_gate where singleton and not enabled for share;
 if not found then return false; end if;
 perform 1 from private.full_checkout_pilot where singleton and enabled and business_id=p_business_id for share;
 return found;
end $lock$;
revoke all on function private.lock_full_checkout_pilot(uuid) from public, anon, authenticated, service_role;

do $install$
declare
 sale text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 sale_access text:=pg_get_functiondef('private.business_sale_write_allowed(uuid,uuid)'::regprocedure);
 payment text:=pg_get_functiondef('public.record_business_customer_payment(uuid,uuid,uuid,numeric,date,text)'::regprocedure);
 payment_access text:=pg_get_functiondef('public.can_record_business_customer_payment(uuid)'::regprocedure);
 stock_guard text:=pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
 sale_lock constant text:='  perform 1 from private.business_sales_gate where enabled is true for share;';
 old_replay constant text:='not exists(select from private.business_customer_payment_gate g where g.enabled=true for share)';
 old_write constant text:='    perform 1 from private.business_customer_payment_gate g where g.enabled=true for share;';
 sale_read constant text:='exists(select 1 from private.business_sales_gate g where g.singleton is true and g.enabled is true)';
 payment_lock constant text:=E'  perform 1 from private.business_customer_payment_gate\n  where enabled is true\n  for share;';
 payment_read constant text:='exists(select 1 from private.business_customer_payment_gate where enabled is true)';
 payment_trigger constant text:=E'not exists (\n      select 1 from private.business_customer_payment_gate\n      where enabled is true\n    )';
 item record;
begin
 if not exists(select 1 from private.business_sales_gate where singleton and not enabled for share)
 or not exists(select 1 from private.business_customer_payment_gate where singleton and not enabled for share)
 then raise exception 'Broad checkout switches must already be off'; end if;

 if md5(sale)<>'a06544bb1031a8b9a642d08032b74994' or md5(sale_access)<>'f83eaf65c57b23dc5bd834b573f6b790'
  or md5(payment)<>'e184d578132987fa357e7b1b57b8eba6' or md5(payment_access)<>'a0b99e028835df8b6d7b9e41163a1148'
  or md5(stock_guard)<>'9219d9ada864436be65a265e30266a56'
 then raise exception 'Checkout baseline changed; review the pilot before installation'; end if;

 for item in select * from (values (sale,sale_lock),(sale,old_replay),(sale,old_write),
   (sale_access,sale_read),(payment,payment_lock),(payment_access,payment_read),(stock_guard,payment_trigger)
 ) as a(body,needle) loop
  if (length(item.body)-length(replace(item.body,item.needle,'')))/length(item.needle)<>1 then
   raise exception 'Expected pilot gate anchor missing';
  end if;
 end loop;

 -- Replace only the broad gate clauses, not authorization, pricing, stock,
 -- transaction context, stock setup, verification or recovery.
 execute replace(replace(replace(sale,sale_lock,
   '  perform 1 where private.lock_full_checkout_pilot(p_business_id);'),old_replay,
   'not private.full_checkout_pilot_allowed(p_business_id)'),old_write,
   '    perform 1 where private.lock_full_checkout_pilot(p_business_id);');
 execute replace(sale_access,sale_read,'private.full_checkout_pilot_allowed(p_business_id)');
 execute replace(payment,payment_lock,'  perform 1 where private.lock_full_checkout_pilot(p_business_id);');
 execute replace(payment_access,payment_read,'private.full_checkout_pilot_allowed(p_business_id)');
 execute replace(stock_guard,payment_trigger,'not private.full_checkout_pilot_allowed(new.business_id)');
end $install$;

-- BEGIN SOURCE: candidate-reconcile-verified-bare-crates.sql
-- Candidate only. The reviewed operation handles bare crates, not bottles,
-- complete brewery pools, or sales. No stock changes on installation.
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.verified_opening_bare_crate_types (
 source_key text primary key,
 label text not null,
 pockets integer not null check(pockets between 1 and 120)
);
insert into private.verified_opening_bare_crate_types values
 ('crate:nb-medium-heineken20','Medium Heineken crate',20),
 ('crate:nb-small-legend24','Small Legend crate',24),
 ('crate:nb-general24','NBL crate',24);
alter table private.verified_opening_bare_crate_types enable row level security;
revoke all on private.verified_opening_bare_crate_types from public,anon,authenticated,service_role;

create table private.opening_bare_crate_transfers (
 business_id uuid not null,
 brewery text not null check(brewery='NB'),
 source_key text not null references private.verified_opening_bare_crate_types(source_key),
 crate_type_id uuid not null,
 request_id uuid not null,
 actor uuid not null references auth.users(id),
 quantity integer not null check(quantity>0),
 review_token text not null,
 transferred_at timestamptz not null default clock_timestamp(),
 primary key (business_id,brewery,source_key),
 unique (business_id,crate_type_id),
 foreign key (business_id,brewery,source_key) references private.owner_opening_return_reserve(business_id,brewery,source_key),
 foreign key (business_id,crate_type_id) references public.crate_types(business_id,id),
 foreign key (business_id,request_id) references private.business_empty_crate_counts(business_id,request_id)
);
alter table private.opening_bare_crate_transfers enable row level security;
revoke all on private.opening_bare_crate_transfers from public,anon,authenticated,service_role;

-- Kept private until an owner-facing release explicitly enables this action.
create function private.reconcile_opening_bare_crate(
 depot uuid, source text, approved_token text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $body$
declare
 owner_id uuid:=auth.uid();
 ref private.verified_opening_bare_crate_types%rowtype;
 previous private.opening_bare_crate_transfers%rowtype;
 target uuid; quantity integer; matches uuid[]; plan jsonb; token text;
 req uuid; logged jsonb; code text:=split_part(source,':',2);
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where m.business_id=depot and m.user_id=owner_id and m.member_kind='owner' and m.status='active'
  and b.legacy_singleton is null and b.status='setup' for share of m for update of b;
 if not found then raise exception 'Depot setup unavailable' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||depot::text,0));
 select * into previous from private.opening_bare_crate_transfers t
  where t.business_id=depot and t.brewery='NB' and t.source_key=source;
 if found then
  if approved_token is not null and
    (previous.actor is distinct from owner_id or previous.review_token is distinct from approved_token)
  then raise exception 'This saved count was already transferred' using errcode='40001'; end if;
  return jsonb_build_object('state','posted','source',source,'quantity',previous.quantity);
 end if;
 if not exists(select from private.business_sales_gate where singleton and not enabled for share) then
  raise exception 'Sales must remain off' using errcode='42501';
 end if;
 select * into ref from private.verified_opening_bare_crate_types where source_key=source for share;
 select r.observed_quantity into quantity from private.owner_opening_return_reserve r
  join private.owner_opening_return_receipts o on o.business_id=r.business_id
  where r.business_id=depot and r.brewery='NB' and r.source_key=source and r.disposition='unlinked'
   and exists(select 1 from jsonb_array_elements(o.receipt->'items') i where i->>'key'=source
    and i->>'brewery'='NB' and i->>'kind'='crate' and i->>'disposition'='unlinked'
    and i->'quantity'=to_jsonb(r.observed_quantity))
  for share of r,o;
 if quantity is null or ref.source_key is null then
  return jsonb_build_object('state','blocked','reason','not_verified');
 end if;
 -- Never resolve an identity by pocket count alone. A candidate exact name
 -- without the trusted variant or link is ambiguous, not permission to merge.
 select array_agg(t.id order by t.id) into matches from public.crate_types t
  where t.business_id=depot and (t.variant=code or upper(t.name)=upper(ref.label)
   or exists(select from private.depot_crate_reference_links l
    where l.business_id=depot and l.crate_type_id=t.id and l.crate_code=code));
 if coalesce(cardinality(matches),0)>1 then
  return jsonb_build_object('state','blocked','reason','ambiguous_crate');
 end if;
 target:=matches[1];
 if target is not null and not exists(
   select from public.crate_types t where t.id=target and t.business_id=depot
    and not t.is_legacy and t.empty_family='NB' and t.pocket_count=ref.pockets
    and (t.variant=code or exists(select from private.depot_crate_reference_links l
      where l.business_id=depot and l.crate_type_id=t.id and l.crate_code=code))
    and not exists(select from private.depot_crate_reference_links l where l.business_id=depot
      and l.crate_type_id=t.id and l.crate_code<>code)
   for share of t
 ) then return jsonb_build_object('state','blocked','reason','ambiguous_crate'); end if;
 -- Prior stock can already include these pieces. Never add to it blindly.
 if target is not null and exists(select from public.empty_crate_stock
   where business_id=depot and crate_type_id=target) then
  return jsonb_build_object('state','blocked','reason','stock_already_exists');
 end if;
 plan:=jsonb_build_object('state','ready','businessId',depot,'source',source,
  'label',ref.label,'pockets',ref.pockets,'quantity',quantity,'target',target);
 token:=encode(sha256(convert_to(jsonb_build_array(owner_id,plan)::text,'UTF8')),'hex');
 if approved_token is null then return plan||jsonb_build_object('token',token); end if;
 if approved_token is distinct from token then raise exception 'Refresh the review' using errcode='40001'; end if;
 if target is null then
  target:=public.create_business_crate_type(depot,gen_random_uuid(),ref.label,'NB',ref.pockets,code);
 end if;
 req:=gen_random_uuid();
 logged:=public.count_business_empty_crates(depot,req,target,quantity,0,(now() at time zone 'Africa/Lagos')::date);
 if logged->>'previous' is distinct from '0' or logged->>'quantity' is distinct from quantity::text
 then raise exception 'Crate transfer did not match review' using errcode='23514'; end if;
 insert into private.opening_bare_crate_transfers(business_id,brewery,source_key,crate_type_id,request_id,actor,quantity,review_token)
 values(depot,'NB',source,target,req,owner_id,quantity,token);
 return jsonb_build_object('state','posted','source',source,'quantity',quantity);
end $body$;
revoke all on function private.reconcile_opening_bare_crate(uuid,text,text) from public,anon,authenticated,service_role;

-- BEGIN SOURCE: candidate-owner-pilot-handoff.sql
-- Candidate only, after scoped full checkout. Installs no active depot or pilot.

set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.depot_pilot_owner_confirmations (
 business_id uuid not null references private.businesses(id),
 request_id uuid not null,
 actor_id uuid not null references auth.users(id),
 review_token text not null check(review_token ~ '^[a-f0-9]{64}$'),
 snapshot jsonb not null,
 confirmed_at timestamptz not null default clock_timestamp(),
 primary key(business_id,request_id)
);
create table private.depot_pilot_opening_activations (
 business_id uuid primary key references private.businesses(id),
 confirmation_id uuid not null,
 activation_tx bigint not null,
 activated_at timestamptz not null default clock_timestamp(),
 foreign key(business_id,confirmation_id) references private.depot_pilot_owner_confirmations(business_id,request_id)
);
alter table private.depot_pilot_owner_confirmations enable row level security;
alter table private.depot_pilot_opening_activations enable row level security;
revoke all on private.depot_pilot_owner_confirmations,private.depot_pilot_opening_activations from public,anon,authenticated,service_role;

create function private.depot_pilot_review_snapshot(p_depot uuid)
returns jsonb language sql stable security definer set search_path='' as $snapshot$
 with drinks as (
  select r.receipt from private.owner_starting_stock_receipts r where r.business_id=p_depot
 ), returns as (
  select r.receipt from private.owner_opening_return_receipts r where r.business_id=p_depot
 ), expected_drinks as (
  select i->>'productId' as resource,(i->>'total')::integer as quantity,(i->>'pack')::integer as pack,
   (i->>'selling')::integer as price,i->>'name' as name,(i->>'full')::integer as full,(i->>'loose')::integer as loose
  from drinks d cross join lateral jsonb_array_elements(d.receipt->'posted') i
 ), actual_drinks as (
  select s.product_id::text as resource,s.total_bottles as quantity,p.is_active,p.bottles_per_crate as pack,p.full_crate_price as price
  from public.stock s left join public.products p on p.business_id=s.business_id and p.id=s.product_id
  where s.business_id=p_depot
 ), transfers as (
  select t.brewery,t.source_key,t.crate_type_id::text as resource,t.quantity from private.opening_bare_crate_transfers t
  where t.business_id=p_depot
 ), expected_empties as (
  select i->>'kind' as kind,i->>'resource' as resource,(i->>'quantity')::integer as quantity,i->>'label' as label
  from returns e cross join lateral jsonb_array_elements(e.receipt->'items') i where i->>'disposition'='exact'
  union all
  select 'crate',t.resource,t.quantity,ct.name from transfers t left join public.crate_types ct
    on ct.business_id=p_depot and ct.id::text=t.resource
 ), actual_empties as (
  select 'crate' as kind,s.crate_type_id::text as resource,s.quantity from public.empty_crate_stock s where s.business_id=p_depot
  union all
  select 'bottle',s.bottle_type,s.quantity from public.empty_bottle_stock s where s.business_id=p_depot
 ), held as (
  select i->>'brewery' as brewery,i->>'key' as key,i->>'kind' as kind,i->>'label' as label,
   i->>'disposition' as disposition,(i->>'quantity')::integer as quantity
  from returns e cross join lateral jsonb_array_elements(e.receipt->'items') i
  where i->>'disposition' in ('unlinked','brewery_pool')
 ), reserve as (
  select r.brewery,r.source_key as key,r.disposition,r.observed_quantity as quantity
  from private.owner_opening_return_reserve r where r.business_id=p_depot
 ), reserve_diff as (
  (select brewery,key,disposition,quantity from held except select * from reserve)
  union all
  (select * from reserve except select brewery,key,disposition,quantity from held)
 ), results as (
  select coalesce(exists(select 1 from drinks where receipt->>'state'='posted'),false)
    and exists(select 1 from returns where receipt->>'state'='posted')
    and exists(select 1 from expected_drinks)
    and not exists(select 1 from expected_drinks group by resource having count(*)<>1 or resource is null)
    and not exists(select 1 from expected_empties group by kind,resource having count(*)<>1 or resource is null)
    and not exists(select 1 from expected_drinks e full join actual_drinks a using(resource)
      where case when e.resource is null then coalesce(a.quantity,0)<>0 else
       e.quantity is null or e.full is null or e.loose is null or e.quantity::bigint is distinct from (e.full::bigint*e.pack+e.loose) or e.quantity is distinct from a.quantity or e.pack is distinct from a.pack or
       e.price<=0 or e.price is distinct from a.price or a.is_active is distinct from true end)
    and not exists(select 1 from expected_empties e full join actual_empties a using(kind,resource)
      where coalesce(e.quantity,0) is distinct from coalesce(a.quantity,0))
    and not exists(select 1 from reserve_diff)
    and not exists(select 1 from transfers t left join held h on h.brewery=t.brewery and h.key=t.source_key
      where h.kind is distinct from 'crate' or h.disposition is distinct from 'unlinked' or h.quantity is distinct from t.quantity)
    and not exists(select 1 from public.sales s where s.business_id=p_depot) as matches
 )
 select jsonb_build_object(
   'matches',results.matches,
   'drinks',coalesce((select jsonb_agg(to_jsonb(e) order by e.name,e.resource) from expected_drinks e),'[]'::jsonb),
   'checkedZero',coalesce((select receipt->'deferredCheckedZero' from drinks),'[]'::jsonb),
   'exactEmpties',coalesce((select jsonb_agg(to_jsonb(e) order by e.kind,e.resource) from expected_empties e),'[]'::jsonb),
   'held',coalesce((select jsonb_agg(to_jsonb(h) order by h.brewery,h.key) from held h
     where not exists(select 1 from transfers t where t.brewery=h.brewery and t.source_key=h.key)),'[]'::jsonb),
   'drinkReceipt', (select receipt from drinks),
   'emptiesReceipt', (select receipt from returns))
 from results;
$snapshot$;
revoke all on function private.depot_pilot_review_snapshot(uuid) from public,anon,authenticated,service_role;

-- An owner may inspect and attest; this RPC never moves stock or opens sales.
-- The private digest covers the full snapshot, but raw IDs/receipts aren't exposed.
create function public.review_depot_pilot_opening(p_depot uuid,p_request uuid default null,p_token text default null,
 p_stock_checked boolean default false,p_keep_held_separate boolean default false)
returns jsonb language plpgsql volatile security definer set search_path='' as $review$
declare
 actor uuid:=auth.uid(); s jsonb; token text; r private.depot_pilot_owner_confirmations%rowtype; shown jsonb;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where m.business_id=p_depot and m.user_id=actor and m.member_kind='owner' and m.status='active'
   and b.status='setup' and b.legacy_singleton is null for share of m for update of b;
 if not found then raise exception 'Depot review is unavailable' using errcode='42501'; end if;
 s:=private.depot_pilot_review_snapshot(p_depot);
 token:=encode(sha256(convert_to(jsonb_build_array(p_depot,actor,s)::text,'UTF8')),'hex');
 if p_request is null and p_token is null then
  select coalesce(jsonb_agg(jsonb_build_object('drink',d->>'name','bottles',d->'quantity','pack',d->'pack',
   'cratePrice',d->'price','full',d->'full','loose',d->'loose') order by d->>'name',d->>'resource'),'[]'::jsonb) into shown from jsonb_array_elements(s->'drinks') d;
  return jsonb_build_object('countsMatch',s->'matches','reviewToken',token,'drinks',shown,
   'saved',exists(select 1 from private.depot_pilot_owner_confirmations c where c.business_id=p_depot
    and c.actor_id=actor and c.review_token=token and c.confirmed_at>=clock_timestamp()-interval '24 hours'),
   'checkedZero',jsonb_array_length(s->'checkedZero'),
   'exactEmpties',(select coalesce(jsonb_agg(e-'resource' order by e->>'kind',e->>'label'),'[]') from jsonb_array_elements(s->'exactEmpties') e),
   'held',(select coalesce(jsonb_agg(h-'key' order by h->>'brewery',h->>'label'),'[]') from jsonb_array_elements(s->'held') h));
 end if;

 if p_request is null or p_token is null or p_stock_checked is distinct from true
  or (jsonb_array_length(s->'held')>0 and p_keep_held_separate is distinct from true)
 then raise exception 'Confirm the physical stock and any held empties before saving' using errcode='22023'; end if;
 if s->>'matches' is distinct from 'true' or p_token is distinct from token
 then raise exception 'Opening records changed or do not match. Review again.' using errcode='40001'; end if;
 select * into r from private.depot_pilot_owner_confirmations where business_id=p_depot and request_id=p_request;
 if found then
  if r.actor_id is distinct from actor or r.review_token is distinct from token then
   raise exception 'This request belongs to another review' using errcode='22023'; end if;
  return jsonb_build_object('state','saved','replayed',true);
 end if;
 insert into private.depot_pilot_owner_confirmations (business_id,request_id,actor_id,review_token,snapshot)
 values(p_depot,p_request,actor,token,s);
 return jsonb_build_object('state','saved','replayed',false);
end $review$;
revoke all on function public.review_depot_pilot_opening(uuid,uuid,text,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.review_depot_pilot_opening(uuid,uuid,text,boolean,boolean) to authenticated;

-- Replace the unconditional hold only with same-transaction, per-depot audited
-- approval. Unrelated activation routes still hit exactly the same hold.
do $install$
begin
 if md5(pg_get_functiondef('private.guard_owner_starting_stock_activation()'::regprocedure))
  is distinct from 'ac3b22e76e6b273919c8ce51af450167'
 then raise exception 'Opening stock guard changed'; end if;
end $install$;
create or replace function private.guard_owner_starting_stock_activation() returns trigger
language plpgsql security definer set search_path='' as $hold$
begin
 if new.status='active' and old.status is distinct from new.status
   and exists(select from private.owner_starting_stock_receipts where business_id=new.id)
   and not exists(select from private.depot_pilot_opening_activations
      where business_id=new.id and activation_tx=txid_current())
 then raise exception 'Opening sales requires a verified operational release' using errcode='42501'; end if;
 return new;
end $hold$;

-- Operator only, not exposed to Supabase app roles. Activates business status;
-- the pilot switch stays paused. Never call from a production test.
create function private.activate_reviewed_depot_pilot(p_depot uuid,p_confirmation uuid)
returns void language plpgsql volatile security definer set search_path='' as $activate$
declare v private.depot_pilot_owner_confirmations%rowtype;
begin
 select * into v from private.depot_pilot_owner_confirmations where business_id=p_depot and request_id=p_confirmation;
 if not found then raise exception 'A saved owner review is required' using errcode='42501'; end if;
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where m.user_id=v.actor_id and m.business_id=p_depot and m.status='active' and m.member_kind='owner'
  and b.status='setup' and b.legacy_singleton is null for share of m for update of b;
 if not found then raise exception 'The reviewed depot or owner is no longer eligible' using errcode='42501'; end if;
 perform 1 from private.business_sales_gate where singleton and not enabled for share;
 if not found then raise exception 'Broad checkout must be paused' using errcode='42501'; end if;
 perform 1 from private.business_customer_payment_gate where singleton and not enabled for share;
 if not found then raise exception 'Broad payments must be paused' using errcode='42501'; end if;
 perform 1 from private.full_checkout_pilot where singleton and business_id=p_depot and not enabled for share;
 if not found then raise exception 'Select this depot for the paused pilot first' using errcode='42501'; end if;
 if v.confirmed_at < clock_timestamp()-interval '24 hours'
  or v.snapshot is distinct from private.depot_pilot_review_snapshot(p_depot)
 then raise exception 'The owner must review the opening again' using errcode='40001'; end if;
 insert into private.depot_pilot_opening_activations(business_id,confirmation_id,activation_tx)
 values(p_depot,p_confirmation,txid_current());
 update private.businesses set status='active' where id=p_depot and status='setup';
 if not found then raise exception 'The depot status changed' using errcode='40001'; end if;
end $activate$;
revoke all on function private.activate_reviewed_depot_pilot(uuid,uuid) from public,anon,authenticated,service_role;

do $release_result$
begin
 if not exists(select 1 from private.full_checkout_pilot where singleton and not enabled and business_id is null)
 or not exists(select 1 from private.business_sales_gate where singleton and not enabled)
 or not exists(select 1 from private.business_customer_payment_gate where singleton and not enabled)
 then raise exception 'Checkout did not remain off after schema installation'; end if;
 if (select provolatile from pg_proc where oid='public.owner_checkout_previous_balance(uuid,uuid)'::regprocedure) is distinct from 'v'
 or has_function_privilege('anon','public.owner_checkout_previous_balance(uuid,uuid)','execute')
 or has_function_privilege('authenticated','private.activate_reviewed_depot_pilot(uuid,uuid)','execute')
 then raise exception 'Checkout ACL or balance endpoint contract changed'; end if;
end $release_result$;
commit;
