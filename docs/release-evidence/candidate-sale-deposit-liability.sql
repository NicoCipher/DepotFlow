-- Candidate only. A charge receipt is a refundable liability, not drink
-- revenue, paid drink amount, old debt collection, or a stock adjustment.
-- No public function and no checkout hook until a follow-on release.
begin;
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
commit;
