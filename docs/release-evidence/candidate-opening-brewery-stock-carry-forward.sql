-- Install after the posted opening-return handoff and the brewery purchase ledger.
-- Does not carry any historical counts forward until an authorized stock reconciliation.
begin;
set local lock_timeout='5s';
set local statement_timeout='45s';

create table private.opening_brewery_stock_carry_forward (
  business_id uuid not null,
  brewery text not null check(brewery in ('NB','IB','GN')),
  source_key text not null check(source_key = 'complete:' || lower(brewery)),
  source_revision uuid not null,
  quantity integer not null check(quantity > 0),
  approval_ref text not null check(length(approval_ref) between 10 and 200),
  recorded_by name not null default session_user,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(business_id,brewery),
  foreign key(business_id,brewery,source_key)
    references private.owner_opening_return_reserve(business_id,brewery,source_key)
);
alter table private.opening_brewery_stock_carry_forward enable row level security;
revoke all on private.opening_brewery_stock_carry_forward from public,anon,authenticated,service_role;

create function private.carry_forward_confirmed_opening_brewery_stock(
 p_business_id uuid,p_source_revision uuid,p_counts jsonb,p_approval_ref text
) returns jsonb language plpgsql set search_path='' as $$
declare
 v_receipt jsonb;
 v_key text;
 v_saved integer;
 v_quantity integer;
 v_pair record;
begin
 if p_business_id is null or p_source_revision is null
   or jsonb_typeof(p_counts) is distinct from 'object' or p_counts='{}'::jsonb
   or length(coalesce(p_approval_ref,'')) not between 10 and 200
   or exists(select 1 from jsonb_each_text(p_counts) j
     where j.key not in ('NB','IB','GN') or j.value is null or j.value !~ '^[1-9][0-9]{0,7}$'
       or jsonb_typeof(p_counts->j.key) <> 'number') then
   raise exception 'Specify confirmed physical complete sets and the approval record' using errcode='22023';
 end if;
 select r.receipt into v_receipt from private.owner_opening_return_receipts r
   join private.businesses b on b.id=r.business_id
   where b.id=p_business_id and b.status='active' and b.legacy_singleton is null for update of r;
 if not found or v_receipt->>'state' is distinct from 'posted'
   or v_receipt->>'sourceRevision' is distinct from p_source_revision::text then
   raise exception 'Opening count revision is not the posted active-depot count' using errcode='22023';
 end if;
 for v_pair in select * from jsonb_each_text(p_counts) order by key loop
   v_key := 'complete:' || lower(v_pair.key);
   v_quantity := v_pair.value::integer;
   if not exists(select 1 from private.owner_opening_return_reserve
     where business_id=p_business_id and brewery=v_pair.key and source_key=v_key
       and disposition='brewery_pool' and observed_quantity>=v_quantity)
     or coalesce((v_receipt #>> array['counts',v_pair.key,v_key])::int,0)<v_quantity then
     raise exception 'Confirmed sets exceed the posted opening record' using errcode='22023';
   end if;
   select quantity into v_saved from private.opening_brewery_stock_carry_forward
     where business_id=p_business_id and brewery=v_pair.key;
   if found then
     if v_saved<>v_quantity then
       raise exception 'Opening stock was already carried forward; use a new stock reconciliation' using errcode='23505';
     end if;
   else
     insert into private.opening_brewery_stock_carry_forward
       (business_id,brewery,source_key,source_revision,quantity,approval_ref)
       values(p_business_id,v_pair.key,v_key,p_source_revision,v_quantity,p_approval_ref);
   end if;
 end loop;
 return p_counts;
end;
$$;
revoke all on function private.carry_forward_confirmed_opening_brewery_stock(uuid,uuid,jsonb,text)
 from public,anon,authenticated,service_role;

-- Starting sets and customer returns are distinct sources, spent from one balance.
create or replace function private.available_brewery_return_sets(p_business_id uuid)
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_object_agg(t.brewery,t.remaining),'{}'::jsonb)
 from (
   select a.brewery,sum(a.quantity) -
     coalesce((select sum(d.quantity) from private.stock_delivery_brewery_empties d
       where d.business_id=p_business_id and d.brewery=a.brewery),0) remaining
   from (
     select brewery,quantity from private.brewery_surplus_empty_stock where business_id=p_business_id
     union all
     select brewery,quantity from private.opening_brewery_stock_carry_forward where business_id=p_business_id
   ) a group by a.brewery
 ) t where t.remaining>0;
$$;
revoke all on function private.available_brewery_return_sets(uuid) from public,anon,authenticated,service_role;
commit;
