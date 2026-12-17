-- Rollback-only first slice: a separate empty crate leaving with a reviewed sale.
-- This file stages the receipt/attempt contract. It does not patch stock triggers,
-- expose a writer or execute any real stock movement.
begin;

create table private.checkout_extra_crate_issues (
 sale_id uuid primary key references public.sales(id),
 business_id uuid not null, request_id uuid not null, customer_id uuid not null,
 crate_type_id uuid not null references public.crate_types(id), quantity integer not null check(quantity=1),
 pocket_count integer not null check(pocket_count between 1 and 120), empty_family text not null,
 stock_before integer not null check(stock_before>=1), stock_after integer not null,
 owed_before integer not null check(owed_before>=0), owed_after integer not null,
 check(stock_after=stock_before-quantity), check(owed_after=owed_before+quantity),
 unique(business_id,request_id)
);
alter table private.checkout_extra_crate_issues enable row level security;
revoke all on private.checkout_extra_crate_issues from public,anon,authenticated,service_role;

-- A future writer populates this private table only after locking the selected
-- crate stock and existing obligation. Its exact facts are the narrow trigger
-- contract; there is no session flag that grants a general stock-write privilege.
create table private.checkout_extra_crate_attempts (
 transaction_id bigint primary key, business_id uuid not null, request_id uuid not null,
 customer_id uuid not null, actor_id uuid not null, crate_type_id uuid not null,
 pocket_count integer not null check(pocket_count between 1 and 120),
 empty_family text not null check(btrim(empty_family)<>''),
 stock_before integer not null check(stock_before>=1),
 owed_before integer not null check(owed_before between 0 and 2147483646)
);
alter table private.checkout_extra_crate_attempts enable row level security;
revoke all on private.checkout_extra_crate_attempts from public,anon,authenticated,service_role;

create function private.is_exact_checkout_extra_crate_delta(
 p_relation text,p_depot uuid,p_customer uuid,p_crate_type uuid,p_before integer,p_after integer
) returns boolean language sql volatile set search_path='' as $match$
 select exists(
  select 1 from private.checkout_extra_crate_attempts a
  join public.sales s on s.business_id=a.business_id and s.request_id=a.request_id
    and s.customer_id=a.customer_id
  join private.checkout_extra_crate_issues i on i.sale_id=s.id and i.business_id=a.business_id
    and i.request_id=a.request_id and i.customer_id=a.customer_id and i.crate_type_id=a.crate_type_id
    and i.stock_before=a.stock_before and i.owed_before=a.owed_before
    and i.pocket_count=a.pocket_count and i.empty_family=a.empty_family
  join public.crate_types t on t.business_id=a.business_id and t.id=a.crate_type_id
    and t.pocket_count=a.pocket_count and t.empty_family=a.empty_family and not t.is_legacy
  where a.transaction_id=pg_catalog.txid_current() and a.actor_id=auth.uid()
   and a.business_id=p_depot and a.crate_type_id=p_crate_type
   and private.business_sale_write_allowed(p_depot,auth.uid())
   and s.request_payload->'extraEmptyCrate'=jsonb_build_object(
     'crateTypeId',a.crate_type_id,'pocketCount',a.pocket_count,'family',a.empty_family,'quantity',1)
   and (
     (p_relation='empty_crate_stock' and p_customer is null and
      p_before=a.stock_before and p_after=a.stock_before-1)
     or (p_relation='crate_obligations' and p_customer=a.customer_id and
      p_before=a.owed_before and p_after=a.owed_before+1)
   )
 );
$match$;
revoke all on function private.is_exact_checkout_extra_crate_delta(text,uuid,uuid,uuid,integer,integer)
 from public,anon,authenticated,service_role;

rollback;
