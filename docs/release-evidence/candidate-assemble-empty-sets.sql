-- Disposable candidate only. Do not install on production.
-- Requires #398's exact typed-stock revision and the existing owner count writers.
-- Never enrolls a depot or exposes a public API.
begin;
set local lock_timeout='5s';
create table private.empty_set_assembly_gates (
  business_id uuid primary key references private.businesses(id), enabled boolean not null default false
);
create table private.empty_set_assembly_receipts (
 business_id uuid not null references private.businesses(id), request_id uuid not null,
 actor_id uuid not null references auth.users(id), business_date date not null,
 crate_type_id uuid not null, bottle_type text not null, brewery text not null check(brewery in ('NB','IB','GN')),
 quantity integer not null check(quantity>0), bottle_quantity integer not null check(bottle_quantity>0),
 crate_count_id uuid not null, bottle_count_id uuid not null, submitted jsonb not null, receipt jsonb not null,
 primary key (business_id,request_id),
 foreign key (business_id,crate_type_id) references public.crate_types(business_id,id),
 foreign key (business_id,crate_count_id) references private.business_empty_crate_counts(business_id,request_id),
 foreign key (business_id,bottle_count_id) references private.business_empty_bottle_counts(business_id,request_id)
);
create index empty_set_assembly_by_brewery on private.empty_set_assembly_receipts(business_id,brewery);
alter table private.empty_set_assembly_gates enable row level security;
alter table private.empty_set_assembly_receipts enable row level security;
revoke all on private.empty_set_assembly_gates, private.empty_set_assembly_receipts from public,anon,authenticated,service_role;

create function private.assemble_confirmed_empty_sets(
 p_business uuid,p_request uuid,p_product uuid,p_crate uuid,p_bottle text,p_expected_pockets integer,
 p_expected_crates integer,p_crate_revision bigint,p_expected_bottles integer,p_bare_seen integer,
 p_sets integer,p_date date
) returns jsonb language plpgsql volatile set search_path='' as $write$
declare
 v_actor uuid:=auth.uid();
 v_family text; v_pockets integer; v_crates integer; v_crate_revision bigint; v_bottles integer;
 v_use integer; v_request jsonb; v_receipt jsonb; v_crate_receipt jsonb; v_bottle_receipt jsonb;
 v_crate_count uuid:=gen_random_uuid(); v_bottle_count uuid:=gen_random_uuid();
 v_previous private.empty_set_assembly_receipts%rowtype;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where m.business_id=p_business and m.user_id=v_actor and m.member_kind='owner'
   and m.status='active' and b.legacy_singleton is null and b.status='active' for share of m,b;
 if not found then raise exception 'Empty set assembly unavailable' using errcode='42501'; end if;
 if p_request is null or p_product is null or p_crate is null or p_bottle is null
   or p_expected_crates is null or p_crate_revision is null or p_expected_bottles is null
   or p_bare_seen is null or p_sets is null or p_expected_pockets is null
   or p_date is null or p_date>(now() at time zone 'Africa/Lagos')::date
   or p_expected_pockets not between 1 and 120 or p_sets not between 1 and 9999
   or p_bare_seen not between p_sets and p_expected_crates or p_crate_revision<0
 then raise exception 'Check what was physically packed' using errcode='22023'; end if;
 v_request:=jsonb_build_array(p_product,p_crate,p_bottle,p_expected_pockets,p_expected_crates,p_crate_revision,p_expected_bottles,p_bare_seen,p_sets,p_date);

 -- Same lock as the supplier purchase writer. Separate receipts preserve origin.
 perform pg_advisory_xact_lock(hashtextextended('stock-delivery:'||p_business::text,0));
 select * into v_previous from private.empty_set_assembly_receipts where business_id=p_business and request_id=p_request;
 if found then
   if v_previous.actor_id<>v_actor or v_previous.submitted<>v_request then
     raise exception 'This packing request was already used' using errcode='22023';
   end if;
   return v_previous.receipt;
 end if;
 perform 1 from private.empty_set_assembly_gates where business_id=p_business and enabled for share;
 if not found then raise exception 'Empty set assembly is paused' using errcode='42501'; end if;

 select case c.empty_family when 'NB' then 'NB' when 'International Breweries' then 'IB' when 'Guinness' then 'GN' end,c.pocket_count
 into v_family,v_pockets from public.products p join public.crate_types c
  on c.business_id=p.business_id and c.id=p.crate_type_id
 where p.business_id=p_business and p.id=p_product and p.is_active and p.bottles_returnable
 and c.is_legacy=false and c.id=p_crate and p.bottle_type=p_bottle
 and p.bottles_per_crate=c.pocket_count
 for share of p,c;
 if not found or v_family is null or v_pockets is distinct from p_expected_pockets then
   raise exception 'Exact crate and bottle fit changed' using errcode='22023';
 end if;

 -- Only consume the already-posted typed row. Reserved packing shells are in
 -- #398's distinct ledger; never take from it or from unlinked opening stock.
 -- Match crate then bottle order of the existing purchase path.
 select quantity,packing_count_revision into v_crates,v_crate_revision from public.empty_crate_stock
  where business_id=p_business and crate_type_id=p_crate for update;
 if not found or (v_crates,v_crate_revision) is distinct from (p_expected_crates,p_crate_revision) then
   raise exception 'Crates changed since the review' using errcode='40001';
 end if;
 v_use:=p_sets*v_pockets;
 select quantity into v_bottles from public.empty_bottle_stock where business_id=p_business and bottle_type=p_bottle for update;
 if not found or v_bottles is distinct from p_expected_bottles or v_bottles<v_use then
   raise exception 'Bottles changed since the review' using errcode='40001';
 end if;
 -- Reuse the guarded stock writers; receipt joins the two linked deductions as
 -- one packing event. A failure at any later step rolls back the two counts.
 v_crate_receipt:=public.count_business_empty_crates(p_business,v_crate_count,p_crate,v_crates-p_sets,v_crates,p_date);
 v_bottle_receipt:=public.count_business_empty_bottles(p_business,v_bottle_count,p_bottle,v_bottles-v_use,v_bottles,p_date);
 if (v_crate_receipt->>'quantity')::integer is distinct from v_crates-p_sets
    or (v_bottle_receipt->>'quantity')::integer is distinct from v_bottles-v_use then
   raise exception 'Saved counts did not match the packing review' using errcode='23514';
 end if;
 v_receipt:=jsonb_build_object('requestId',p_request,'businessDate',p_date,'crateTypeId',p_crate,'bottleType',p_bottle,
  'brewery',v_family,'completeSetsAdded',p_sets,'bareCratesUsed',p_sets,'looseBottlesUsed',v_use,
  'typedCratesRemaining',v_crates-p_sets,'looseBottlesRemaining',v_bottles-v_use);
 insert into private.empty_set_assembly_receipts values
  (p_business,p_request,v_actor,p_date,p_crate,p_bottle,v_family,p_sets,v_use,v_crate_count,v_bottle_count,v_request,v_receipt);
 return v_receipt;
end
$write$;
revoke all on function private.assemble_confirmed_empty_sets(uuid,uuid,uuid,uuid,text,integer,integer,bigint,integer,integer,integer,date)
 from public,anon,authenticated,service_role;

-- Preserve the exact carried-forward and returned stock terms. Add only saved
-- physical assembly receipts; the existing purchase deductions still apply.
do $pool$
declare
  def text; body text;
  anchor constant text:='     select brewery,quantity from private.opening_brewery_stock_carry_forward where business_id=p_business_id';
begin
 select pg_get_functiondef(p.oid),p.prosrc into strict def,body from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and p.oid='private.available_brewery_return_sets(uuid)'::regprocedure;
 if md5(body)<>'087fae7e079b3aa8da55cc78ac0909cb' or cardinality(string_to_array(def,anchor))<>2 then
  raise exception 'Unexpected brewery-pool version; do not install assembly';
 end if;
 execute replace(def,anchor,anchor || E'\n     union all\n     select brewery,quantity from private.empty_set_assembly_receipts where business_id=p_business_id');
end
$pool$;
commit;
