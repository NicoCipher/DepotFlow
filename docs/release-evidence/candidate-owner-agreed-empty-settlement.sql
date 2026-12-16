-- Follow-on to the scoped customer empty intake candidate. Keep outside
-- the historical checkout release bundle and apply only after intake.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '45s';

create table private.customer_agreed_empty_settlements (
  business_id uuid not null,
  request_id uuid not null,
  customer_id uuid not null,
  actor_id uuid not null,
  expected_balance jsonb not null,
  receipt jsonb not null,
  reason text not null check(length(btrim(reason)) between 8 and 240),
  recorded_at timestamptz not null default now(),
  primary key(business_id,request_id),
  foreign key(business_id,request_id) references private.customer_empty_intake_receipts(business_id,request_id),
  foreign key(business_id,customer_id) references public.customers(business_id,id)
);
create table private.customer_agreed_empty_settlement_context (
  tx bigint not null, business_id uuid not null, request_id uuid not null,
  customer_id uuid not null, actor_id uuid not null,
  kind text not null check(kind in ('bottle','crate')),
  resource text not null, prior_quantity integer not null check(prior_quantity>0),
  primary key(tx,business_id,customer_id,kind,resource),
  foreign key(business_id,request_id) references private.customer_agreed_empty_settlements(business_id,request_id)
);
alter table private.customer_agreed_empty_settlements enable row level security;
alter table private.customer_agreed_empty_settlement_context enable row level security;
revoke all on private.customer_agreed_empty_settlements,private.customer_agreed_empty_settlement_context
  from public, anon, authenticated, service_role;

-- Never turn a deposit or a deposit-backed return into an agreement.
create function private.allows_customer_empty_agreement(p_business_id uuid,p_customer_id uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select not exists (select from public.deposits d where d.business_id=p_business_id and d.customer_id=p_customer_id and d.amount<>0)
    and not exists (select from private.sale_deposit_liabilities d join public.sales s
      on s.id=d.sale_id and s.business_id=d.business_id
      where s.business_id=p_business_id and s.customer_id=p_customer_id);
$$;

create function private.customer_empty_agreement_balance(p_business_id uuid,p_customer_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'bottles',coalesce((select jsonb_agg(jsonb_build_object('name',o.bottle_type,'quantity',o.quantity) order by o.bottle_type)
      from public.bottle_obligations o where o.business_id=p_business_id and o.customer_id=p_customer_id and o.quantity>0),'[]'::jsonb),
    'crates',coalesce((select jsonb_agg(jsonb_build_object('id',o.crate_type_id,
      'name',coalesce(t.name,o.crate_type,'Crate type not recorded'),'pockets',t.pocket_count,'quantity',o.quantity)
      order by o.crate_type_id) from public.crate_obligations o left join public.crate_types t on t.business_id=o.business_id and t.id=o.crate_type_id
      where o.business_id=p_business_id and o.customer_id=p_customer_id and o.quantity>0),'[]'::jsonb));
$$;
revoke all on function private.allows_customer_empty_agreement(uuid,uuid),private.customer_empty_agreement_balance(uuid,uuid)
  from public, anon, authenticated, service_role;

create function public.preview_customer_empty_agreement(p_business_id uuid,p_customer_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when public.can_record_customer_empty_intake(p_business_id)
    and exists(select from public.customers c where c.business_id=p_business_id and c.id=p_customer_id and c.archived_at is null)
    and private.allows_customer_empty_agreement(p_business_id,p_customer_id)
  then private.customer_empty_agreement_balance(p_business_id,p_customer_id) end;
$$;

-- The guarded branch only permits zeroing one old obligation from an
-- already inserted agreement in this exact transaction and owner session.
do $splice$
declare
  source text := pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure);
  anchor constant text := '  if tg_table_schema=''public'' and tg_table_name=''stock_movements'' and tg_op=''INSERT'' then';
  extra constant text := $guard$
  if tg_table_schema='public' and tg_op='UPDATE' and tg_table_name in ('bottle_obligations','crate_obligations') then
    if (to_jsonb(old)-'quantity')=(to_jsonb(new)-'quantity') and new.quantity=0 and exists(
      select from private.customer_agreed_empty_settlement_context c
      where c.tx=txid_current() and c.actor_id=auth.uid() and c.business_id=new.business_id
        and c.customer_id=new.customer_id and c.prior_quantity=old.quantity
        and c.kind=(case when tg_table_name='bottle_obligations' then 'bottle' else 'crate' end)
        and c.resource=coalesce(to_jsonb(new)->>'bottle_type',to_jsonb(new)->>'crate_type_id')
    ) then return new; end if;
  end if;

$guard$;
begin
  if cardinality(string_to_array(source,anchor))<>2 then raise exception 'Cannot locate single agreement guard anchor'; end if;
  execute replace(source,anchor,extra||anchor);
end;
$splice$;

create function private.record_customer_empty_intake_by_agreement(
  p_business_id uuid,p_customer_id uuid,p_request_id uuid,p_business_date date,
  p_complete jsonb,p_bare jsonb,p_loose jsonb,p_expected jsonb,p_reason text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  owner_id uuid := auth.uid();
  reason_text text := btrim(p_reason);
  snapshot jsonb;
  old_receipt private.customer_agreed_empty_settlements%rowtype;
  actual_return jsonb;
  agreement jsonb;
  line jsonb;
  changed integer;
begin
  if p_request_id is null or reason_text is null or length(reason_text) not between 8 and 240
     or p_expected is null or octet_length(p_expected::text)>32768 then
    raise exception 'Review the balance and enter the agreement reason' using errcode='22023';
  end if;
  perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
    where m.business_id=p_business_id and m.user_id=owner_id and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null for share of m,b;
  if not found then raise exception 'Only this depot owner can record an agreement' using errcode='42501'; end if;
  perform 1 from public.customers c where c.business_id=p_business_id and c.id=p_customer_id and c.archived_at is null for update;
  if not found then raise exception 'Customer unavailable' using errcode='42501'; end if;

  select * into old_receipt from private.customer_agreed_empty_settlements
    where business_id=p_business_id and request_id=p_request_id;
  if found then
    if old_receipt.customer_id<>p_customer_id or old_receipt.expected_balance<>p_expected or old_receipt.reason<>reason_text then
      raise exception 'Return request already used for a different agreement' using errcode='22023';
    end if;
    -- Verifies the physical counts/date also match, and reuses the same audit.
    perform private.record_customer_empty_intake(p_business_id,p_customer_id,p_request_id,p_business_date,p_complete,p_bare,p_loose,'[]'::jsonb);
    return old_receipt.receipt;
  end if;

  if not private.allows_customer_empty_agreement(p_business_id,p_customer_id) then
    raise exception 'Use the deposit return workflow for this customer' using errcode='22023';
  end if;
  perform 1 from public.bottle_obligations o where o.business_id=p_business_id and o.customer_id=p_customer_id and o.quantity>0
    order by o.bottle_type for update;
  perform 1 from public.crate_obligations o where o.business_id=p_business_id and o.customer_id=p_customer_id and o.quantity>0
    order by o.crate_type_id for update;
  snapshot := private.customer_empty_agreement_balance(p_business_id,p_customer_id);
  if snapshot is distinct from p_expected then raise exception 'Balance changed; review the agreement again' using errcode='40001'; end if;
  if jsonb_array_length(snapshot->'bottles')+jsonb_array_length(snapshot->'crates')=0 then
    raise exception 'There is no empties balance to settle' using errcode='22023';
  end if;

  actual_return := private.record_customer_empty_intake(p_business_id,p_customer_id,p_request_id,p_business_date,p_complete,p_bare,p_loose,'[]'::jsonb);
  agreement := actual_return || jsonb_build_object('settlementKind','agreement','settledBalance',snapshot,'reason',reason_text);
  insert into private.customer_agreed_empty_settlements(business_id,request_id,customer_id,actor_id,expected_balance,receipt,reason)
    values(p_business_id,p_request_id,p_customer_id,owner_id,snapshot,agreement,reason_text);
  for line in select value from jsonb_array_elements(snapshot->'bottles') loop
    insert into private.customer_agreed_empty_settlement_context values
      (txid_current(),p_business_id,p_request_id,p_customer_id,owner_id,'bottle',line->>'name',(line->>'quantity')::integer);
    update public.bottle_obligations o set quantity=0 where o.business_id=p_business_id and o.customer_id=p_customer_id
      and o.bottle_type=line->>'name' and o.quantity=(line->>'quantity')::integer;
    get diagnostics changed=row_count;
    if changed<>1 then raise exception 'Bottle balance changed' using errcode='40001'; end if;
  end loop;
  for line in select value from jsonb_array_elements(snapshot->'crates') loop
    insert into private.customer_agreed_empty_settlement_context values
      (txid_current(),p_business_id,p_request_id,p_customer_id,owner_id,'crate',line->>'id',(line->>'quantity')::integer);
    update public.crate_obligations o set quantity=0 where o.business_id=p_business_id and o.customer_id=p_customer_id
      and o.crate_type_id=(line->>'id')::uuid and o.quantity=(line->>'quantity')::integer;
    get diagnostics changed=row_count;
    if changed<>1 then raise exception 'Crate balance changed' using errcode='40001'; end if;
  end loop;
  delete from private.customer_agreed_empty_settlement_context where tx=txid_current() and business_id=p_business_id and request_id=p_request_id;
  return agreement;
end;
$$;

create function public.record_customer_empty_intake_by_agreement(
  p_business_id uuid,p_customer_id uuid,p_request_id uuid,p_business_date date,
  p_complete jsonb,p_bare jsonb,p_loose jsonb,p_expected jsonb,p_reason text
) returns jsonb language sql security invoker set search_path='' as $$
  select private.record_customer_empty_intake_by_agreement(p_business_id,p_customer_id,p_request_id,p_business_date,
    p_complete,p_bare,p_loose,p_expected,p_reason);
$$;

revoke all on function public.preview_customer_empty_agreement(uuid,uuid),
  private.record_customer_empty_intake_by_agreement(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,text),
  public.record_customer_empty_intake_by_agreement(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,text)
  from public, anon, authenticated, service_role;
grant execute on function public.preview_customer_empty_agreement(uuid,uuid),
  private.record_customer_empty_intake_by_agreement(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,text),
  public.record_customer_empty_intake_by_agreement(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,text)
  to authenticated;
-- Keep the ordinary receipt as the source for stock surplus. Only customer
-- receipt history gets the separately recorded agreed-settlement audit.
create or replace function public.owner_customer_empty_intakes(p_business_id uuid,p_customer_id uuid)
returns jsonb language sql stable security definer set search_path='' as $history$
  select case when public.can_record_customer_empty_intake(p_business_id)
    and exists(select from public.customers c where c.business_id=p_business_id and c.id=p_customer_id
      and c.archived_at is null)
  then coalesce((select jsonb_agg(x.receipt order by x.recorded_at desc,x.request_id)
    from (select coalesce(a.receipt,r.receipt) as receipt,r.recorded_at,r.request_id
      from private.customer_empty_intake_receipts r
      left join private.customer_agreed_empty_settlements a
        on a.business_id=r.business_id and a.customer_id=r.customer_id and a.request_id=r.request_id
      where r.business_id=p_business_id and r.customer_id=p_customer_id
      order by r.recorded_at desc,r.request_id limit 20) x),'[]'::jsonb) end;
$history$;
revoke all on function public.owner_customer_empty_intakes(uuid,uuid) from public, anon, service_role;
grant execute on function public.owner_customer_empty_intakes(uuid,uuid) to authenticated;

commit;
