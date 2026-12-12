-- Reviewed operator-only correction. Not part of automatic migrations.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.walk_in_date_corrections (
  sale_id uuid primary key references public.sales(id),
  business_id uuid not null references private.businesses(id),
  approval_ref uuid not null unique,
  receipt_number text not null,
  from_date date not null,
  to_date date not null check(to_date = from_date - 1),
  amount integer not null check(amount>0),
  movement_count integer not null check(movement_count>0),
  corrected_by text not null default session_user,
  corrected_at timestamptz not null default clock_timestamp()
);
create table private.walk_in_date_correction_context (
  tx bigint primary key,
  sale_id uuid not null references private.walk_in_date_corrections(sale_id)
);
alter table private.walk_in_date_corrections enable row level security;
alter table private.walk_in_date_correction_context enable row level security;
revoke all on private.walk_in_date_corrections,private.walk_in_date_correction_context
 from public,anon,authenticated,service_role;

do $guard$
declare
 source text:=pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
 anchor constant text:=E'begin\n  select g.business_id into v_business';
 patch constant text:=$patch$begin
  -- No ordinary owner path can enter this operator-only branch.
  if session_user = 'postgres' and tg_op='UPDATE' and tg_table_schema='public'
     and tg_table_name in ('sales','stock_movements') then
    if (to_jsonb(old)-'business_date')=(to_jsonb(new)-'business_date') and exists(
      select 1 from private.walk_in_date_correction_context c
      join private.walk_in_date_corrections a on a.sale_id=c.sale_id
      where c.tx=pg_catalog.txid_current()
        and a.business_id=old.business_id
        and a.from_date=old.business_date and a.to_date=new.business_date
        and a.sale_id=(case when tg_table_name='sales' then old.id
          else (to_jsonb(old)->>'sale_id')::uuid end)
    ) then return new; end if;
  end if;
  select g.business_id into v_business$patch$;
begin
 if position('private.matches_walk_in_sale' in source)=0
 or position('Business sale identity is immutable' in source)=0
 or (length(source)-length(replace(source,anchor,'')))/length(anchor)<>1 then
  raise exception 'The reviewed checkout guard changed';
 end if;
 execute replace(source,anchor,patch);
end;
$guard$;

create function private.correct_paid_walk_in_business_date(
 p_business uuid,p_sale uuid,p_receipt text,p_from date,p_to date,p_amount integer,
 p_expected_movements integer,p_approval uuid
) returns jsonb language plpgsql volatile set search_path='' as $correct$
declare
 s public.sales%rowtype; prior private.walk_in_date_corrections%rowtype;
 actual integer; moved integer;
begin
 if session_user <> 'postgres' then raise exception 'Operator approval required' using errcode='42501'; end if;
 if p_business is null or p_sale is null or p_receipt is null or p_from is null or p_to is null
  or p_to <> p_from-1 or p_amount is null or p_amount<1 or p_approval is null
  or p_expected_movements is null or p_expected_movements<1 then
   raise exception 'Provide the approved receipt and exact adjacent business dates' using errcode='22023';
 end if;
 perform 1 from private.full_checkout_pilot g join private.businesses b on b.id=g.business_id
  where g.singleton and g.enabled and g.business_id=p_business and b.status='active' and b.legacy_singleton is null
  for share of g,b;
 if not found then raise exception 'Pilot depot unavailable' using errcode='42501'; end if;
 select * into s from public.sales where id=p_sale and business_id=p_business for update;
 if not found or s.receipt_number is distinct from p_receipt or s.customer_id is not null
  or s.receipt_status is distinct from 'valid' or s.request_id is null or s.account_receipt is not null
  or s.total_amount is distinct from p_amount or s.paid_amount is distinct from p_amount
  or exists(select 1 from private.sale_deposit_liabilities l where l.sale_id=p_sale) then
   raise exception 'The selected receipt is not the approved paid walk-in' using errcode='22023';
 end if;
 select * into prior from private.walk_in_date_corrections a where a.sale_id=p_sale;
 if found then
   if (prior.business_id,prior.receipt_number,prior.from_date,prior.to_date,prior.amount,prior.movement_count,prior.approval_ref)
      is distinct from (p_business,p_receipt,p_from,p_to,p_amount,p_expected_movements,p_approval)
    or s.business_date is distinct from p_to
    or (select count(*) from public.stock_movements m where m.sale_id=p_sale
       and m.business_id=p_business and m.movement_type='sale' and m.business_date=p_to)<>p_expected_movements
   then raise exception 'Correction already recorded with a different history' using errcode='40001'; end if;
   return jsonb_build_object('state','already_corrected','receipt',p_receipt,'businessDate',p_to);
 end if;
 if s.business_date is distinct from p_from then raise exception 'Sale date changed since review' using errcode='40001'; end if;
 perform 1 from public.stock_movements m where m.sale_id=p_sale order by m.id for update;
 get diagnostics actual=row_count;
 if actual<>p_expected_movements or exists(select 1 from public.stock_movements m where m.sale_id=p_sale
    and (m.business_id is distinct from p_business or m.business_date is distinct from p_from or m.movement_type is distinct from 'sale'))
 then raise exception 'Linked stock history changed since review' using errcode='40001'; end if;

 insert into private.walk_in_date_corrections(sale_id,business_id,approval_ref,receipt_number,from_date,to_date,amount,movement_count)
 values(p_sale,p_business,p_approval,p_receipt,p_from,p_to,p_amount,p_expected_movements);
 insert into private.walk_in_date_correction_context values(pg_catalog.txid_current(),p_sale);
 update public.sales set business_date=p_to where id=p_sale and business_id=p_business;
 update public.stock_movements set business_date=p_to where sale_id=p_sale and business_id=p_business;
 get diagnostics moved=row_count;
 if moved<>p_expected_movements then raise exception 'Not all stock dates changed' using errcode='40001'; end if;
 delete from private.walk_in_date_correction_context where tx=pg_catalog.txid_current();
 return jsonb_build_object('state','corrected','receipt',p_receipt,'businessDate',p_to,'updatedStockDates',moved);
end;
$correct$;
revoke all on function private.correct_paid_walk_in_business_date(uuid,uuid,text,date,date,integer,integer,uuid)
 from public,anon,authenticated,service_role;
commit;
