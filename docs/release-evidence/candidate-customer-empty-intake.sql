begin;

-- An incoming set counted by brewery is not a known physical crate SKU.
-- Preserve the complete sets separately from typed leftovers. This receipt
-- is not a sale, opening count, purchase, refund, or SKU stock movement.
create table private.customer_empty_intake_receipts (
  business_id uuid not null,
  request_id uuid not null,
  customer_id uuid not null,
  actor_id uuid not null,
  business_date date not null,
  input jsonb not null,
  receipt jsonb not null,
  recorded_at timestamptz not null default now(),
  primary key(business_id,request_id),
  foreign key(business_id,customer_id) references public.customers(business_id,id)
);
alter table private.customer_empty_intake_receipts enable row level security;
revoke all on private.customer_empty_intake_receipts from public, anon, authenticated;

-- This context permits only the exact positive reduction already checked by
-- the audited receipt writer. It cannot be set by a direct client write.
create table private.customer_empty_intake_bottle_context (
  tx bigint not null, actor_id uuid not null, business_id uuid not null,
  customer_id uuid not null, bottle_type text not null, reduction integer not null check(reduction>0),
  primary key(tx,business_id,customer_id,bottle_type)
);
alter table private.customer_empty_intake_bottle_context enable row level security;
revoke all on private.customer_empty_intake_bottle_context from public, anon, authenticated;

do $splice$
declare
  source text := pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
  anchor text := '  if tg_table_schema=''public'' and tg_table_name=''stock_movements'' and tg_op=''INSERT'' then';
  extra text := $body$
  if tg_table_schema='public' and tg_table_name='bottle_obligations' and tg_op='UPDATE' then
    if old.business_id=new.business_id and old.customer_id=new.customer_id
      and old.bottle_type=new.bottle_type and new.quantity>=0
      and exists(select from private.customer_empty_intake_bottle_context c
        where c.tx=txid_current() and c.actor_id=auth.uid() and c.business_id=new.business_id
          and c.customer_id=new.customer_id and c.bottle_type=new.bottle_type
          and c.reduction=old.quantity-new.quantity)
    then return new; end if;
  end if;

$body$;
begin
  if length(source)-length(replace(source,anchor,''))<>length(anchor) then
    raise exception 'Bottle intake guard could not locate its single insertion point';
  end if;
  execute replace(source,anchor,extra||anchor);
end;
$splice$;

create function private.record_customer_empty_intake(
  p_business_id uuid, p_customer_id uuid, p_request_id uuid, p_business_date date,
  p_complete jsonb, p_bare jsonb, p_loose jsonb, p_credits jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  request jsonb;
  prior private.customer_empty_intake_receipts%rowtype;
  item jsonb;
  receipt jsonb;
  applied jsonb := '[]'::jsonb;
  qty integer;
  owed integer;
  loose_qty integer;
  from_full integer;
  brew text;
  bottle text;
  full_sets integer;
  partitions jsonb[];
  part jsonb;
  v_count integer;
  v_today date := (now() at time zone 'Africa/Lagos')::date;
begin
  if actor is null or p_request_id is null or p_customer_id is null
      or p_business_id is null or p_business_date is null or p_business_date > v_today then
    raise exception 'Choose a customer and a valid return date' using errcode='22023';
  end if;
  perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
    where m.business_id=p_business_id and m.user_id=actor and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null for share of m,b;
  if not found then raise exception 'This depot is unavailable' using errcode='42501'; end if;

  -- Serialize recording for this customer, including double-click/retries.
  perform 1 from public.customers where id=p_customer_id and business_id=p_business_id and archived_at is null for update;
  if not found then raise exception 'This customer is unavailable' using errcode='42501'; end if;
  request := jsonb_build_object('date',p_business_date,'complete',p_complete,'bare',p_bare,'loose',p_loose,'credits',p_credits);
  if octet_length(request::text)>32768 then
    raise exception 'Return details are too large' using errcode='22023';
  end if;
  select * into prior from private.customer_empty_intake_receipts
    where business_id=p_business_id and request_id=p_request_id;
  if found then
    if prior.customer_id<>p_customer_id or prior.input<>request then
      raise exception 'This return request was already used' using errcode='22023';
    end if;
    return prior.receipt;
  end if;

  partitions := array[p_complete,p_bare,p_loose,p_credits];
  foreach part in array partitions loop
    if jsonb_typeof(part) is distinct from 'array' or jsonb_array_length(part)>100 then
      raise exception 'Invalid return counts' using errcode='22023';
    end if;
    for item in select value from jsonb_array_elements(part) loop
      if jsonb_typeof(item) is distinct from 'object' or jsonb_typeof(item->'quantity') is distinct from 'number'
         or coalesce(item->>'quantity','') !~ '^[1-9][0-9]{0,3}$' then
        raise exception 'Enter a positive whole count' using errcode='22023';
      end if;
    end loop;
  end loop;
  if jsonb_array_length(p_complete)+jsonb_array_length(p_bare)+jsonb_array_length(p_loose)=0 then
    raise exception 'Enter something that was returned' using errcode='22023';
  end if;
  if exists(select from jsonb_array_elements(p_complete) x where coalesce(x->>'brewery','') not in ('NB','IB','GN'))
    or exists(select from jsonb_array_elements(p_complete) x group by x->>'brewery' having count(*)>1)
    or exists(select from jsonb_array_elements(p_bare) x group by x->>'crateId' having count(*)>1)
    or exists(select from jsonb_array_elements(p_loose) x group by x->>'bottleType' having count(*)>1)
    or exists(select from jsonb_array_elements(p_credits) x group by x->>'bottleType' having count(*)>1) then
    raise exception 'Choose each brewery, crate or bottle type once' using errcode='22023';
  end if;
  for item in select value from jsonb_array_elements(p_bare) loop
    if not exists(select from public.crate_types t where t.id::text=item->>'crateId'
       and t.business_id=p_business_id and not t.is_legacy) then
      raise exception 'Choose a crate type from this depot' using errcode='22023';
    end if;
  end loop;
  for item in select value from jsonb_array_elements(p_loose) loop
    if not exists(select from public.products p where p.business_id=p_business_id
       and p.bottles_returnable and p.bottle_type=item->>'bottleType') then
      raise exception 'Choose a bottle type from this depot' using errcode='22023';
    end if;
  end loop;

  -- Whole sets need no variant. A brand-specific credit within a complete
  -- set requires a confirmed count, a matching brewery, and a real debt.
  -- It is an allocation of bottles already included in the set, never a
  -- second loose return. Unknown set contents never clear a named debt.
  for item in select value from jsonb_array_elements(p_credits) order by value->>'bottleType' loop
    bottle := item->>'bottleType';
    qty := (item->>'quantity')::integer;
    if coalesce(item->>'expectedOwed','') !~ '^[1-9][0-9]{0,8}$'
       or coalesce(item->>'fromFullSets','') !~ '^(0|[1-9][0-9]{0,3})$'
       or jsonb_typeof(item->'expectedOwed') is distinct from 'number'
       or jsonb_typeof(item->'fromFullSets') is distinct from 'number' then
      raise exception 'Invalid bottle balance confirmation' using errcode='22023';
    end if;
    from_full := (item->>'fromFullSets')::integer;
    select coalesce(sum((x->>'quantity')::integer),0) into loose_qty from jsonb_array_elements(p_loose) x where x->>'bottleType'=bottle;
    if from_full>qty or qty-from_full>loose_qty then
      raise exception 'Only credit bottles that were counted in this return' using errcode='22023';
    end if;
    if from_full>0 then
      brew := item->>'brewery';
      select coalesce(sum((x->>'quantity')::integer),0) into full_sets from jsonb_array_elements(p_complete) x where x->>'brewery'=brew;
      -- 24 is a ceiling, not an assumed set size or credited bottle count.
      if full_sets=0 or not exists(select from public.products p join public.crate_types t
        on t.id=p.crate_type_id and t.business_id=p.business_id
        where p.business_id=p_business_id and p.bottle_type=bottle and p.bottles_returnable
          and (case t.empty_family when 'NB' then 'NB'
               when 'International Breweries' then 'IB' when 'Guinness' then 'GN' end)=brew)
        or from_full>full_sets*24 then
        raise exception 'Match the counted bottles to a complete set from the same brewery' using errcode='22023';
      end if;
    end if;
    select quantity into owed from public.bottle_obligations b where b.business_id=p_business_id
      and b.customer_id=p_customer_id and b.bottle_type=bottle for update;
    if owed is distinct from (item->>'expectedOwed')::integer or qty>coalesce(owed,0) then
      raise exception 'Bottle balance changed; reload before recording' using errcode='40001';
    end if;
    insert into private.customer_empty_intake_bottle_context values
      (txid_current(),actor,p_business_id,p_customer_id,bottle,qty);
    update public.bottle_obligations b set quantity=owed-qty where b.business_id=p_business_id
      and b.customer_id=p_customer_id and b.bottle_type=bottle and b.quantity=owed;
    get diagnostics v_count = row_count;
    if v_count<>1 then raise exception 'Bottle balance changed' using errcode='40001'; end if;
    delete from private.customer_empty_intake_bottle_context where tx=txid_current() and business_id=p_business_id
      and customer_id=p_customer_id and bottle_type=bottle;
    applied := applied || jsonb_build_array(jsonb_build_object('bottleType',bottle,'credited',qty,'stillOwed',owed-qty));
  end loop;
  -- Several bottle types can share one set. Validate the aggregate too.
  if exists(
    select from jsonb_array_elements(p_credits) x
    where (x->>'fromFullSets')::integer>0
    group by x->>'brewery'
    having sum((x->>'fromFullSets')::integer)>24*coalesce((select sum((fc->>'quantity')::integer)
             from jsonb_array_elements(p_complete) fc where fc->>'brewery'=x->>'brewery'),0)
  ) then raise exception 'More bottles were credited than the complete sets can hold' using errcode='22023'; end if;
  receipt := jsonb_build_object('requestId',p_request_id,'businessDate',p_business_date,
    'complete',p_complete,'bare',p_bare,'loose',p_loose,'bottleCredits',applied,'stockPosted',false);
  insert into private.customer_empty_intake_receipts(business_id,request_id,customer_id,actor_id,business_date,input,receipt)
    values(p_business_id,p_request_id,p_customer_id,actor,p_business_date,request,receipt);
  return receipt;
end;
$$;

create function public.record_customer_empty_intake(
  p_business_id uuid,p_customer_id uuid,p_request_id uuid,p_business_date date,
  p_complete jsonb,p_bare jsonb,p_loose jsonb,p_credits jsonb
) returns jsonb language sql set search_path='' as $$
  select private.record_customer_empty_intake(p_business_id,p_customer_id,p_request_id,p_business_date,p_complete,p_bare,p_loose,p_credits);
$$;
revoke all on function private.record_customer_empty_intake(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb) from public, anon;
revoke all on function public.record_customer_empty_intake(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb) from public, anon;
grant execute on function private.record_customer_empty_intake(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb) to authenticated;
grant execute on function public.record_customer_empty_intake(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb) to authenticated;

create function public.can_record_customer_empty_intake(p_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and exists(
    select from private.business_memberships m join private.businesses b on b.id=m.business_id
    where m.business_id=p_business_id and m.user_id=auth.uid() and m.status='active'
      and m.member_kind='owner' and b.status='active' and b.legacy_singleton is null);
$$;

create function public.owner_customer_empty_intakes(p_business_id uuid,p_customer_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when public.can_record_customer_empty_intake(p_business_id)
    and exists(select from public.customers c where c.business_id=p_business_id and c.id=p_customer_id
      and c.archived_at is null)
  then coalesce((select jsonb_agg(x.receipt order by x.recorded_at desc,x.request_id)
    from (select r.receipt,r.recorded_at,r.request_id from private.customer_empty_intake_receipts r
      where r.business_id=p_business_id and r.customer_id=p_customer_id
      order by r.recorded_at desc,r.request_id limit 20) x),'[]'::jsonb) end;
$$;
revoke all on function public.can_record_customer_empty_intake(uuid) from public, anon;
revoke all on function public.owner_customer_empty_intakes(uuid,uuid) from public, anon;
grant execute on function public.can_record_customer_empty_intake(uuid) to authenticated;
grant execute on function public.owner_customer_empty_intakes(uuid,uuid) to authenticated;

commit;
