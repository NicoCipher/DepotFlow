-- Physical bare-crate totals for the setup pilot, not operational empties.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.depot_opening_brewery_empties (
 business_id uuid not null references private.businesses(id),
 brewery text not null check(brewery in ('NB','IB','GN')),
 quantity integer not null check(quantity>=0),
 revision uuid not null default gen_random_uuid(),
 counted_by uuid not null references auth.users(id),
 counted_at timestamptz not null default clock_timestamp(),
 primary key(business_id,brewery)
);
alter table private.depot_opening_brewery_empties enable row level security;
revoke all on private.depot_opening_brewery_empties from public,anon,authenticated,service_role;

create function public.read_opening_brewery_empties(p_business_id uuid)
returns jsonb language plpgsql volatile security definer set search_path=''
as $read$
declare drinks jsonb;
begin
 drinks:=public.read_depot_bulk_drink_counts(p_business_id);
 if drinks is null or not exists(select 1 from jsonb_array_elements(drinks) x where x->>'looseBottles' is not null)
 then return null; end if;
 return (
  select jsonb_agg(jsonb_build_object('brewery',b.code,'quantity',c.quantity,'revision',c.revision) order by b.position)
  from (values ('NB',1),('IB',2),('GN',3)) b(code,position)
  left join private.depot_opening_brewery_empties c
    on c.business_id=p_business_id and c.brewery=b.code
 );
end;
$read$;
revoke all on function public.read_opening_brewery_empties(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_opening_brewery_empties(uuid) to authenticated;

create function public.save_opening_brewery_empties(p_business_id uuid,p_lines jsonb)
returns jsonb language plpgsql volatile security definer set search_path=''
as $save$
declare line jsonb; code text; requested integer; expected uuid; prior record;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where m.business_id=p_business_id and m.user_id=auth.uid() and m.status='active'
    and m.member_kind='owner' and b.status='setup' and b.legacy_singleton is null for share of m,b;
 if not found then raise exception 'Depot not available' using errcode='42501'; end if;
 perform 1 from private.depot_bulk_drink_gate g where g.singleton and g.enabled and g.business_id=p_business_id for share;
 if not found then raise exception 'Empty-crate count not available' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 if public.read_opening_brewery_empties(p_business_id) is null then
  raise exception 'Count drinks before empties' using errcode='42501';
 end if;
 if jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'Invalid crate counts' using errcode='22023'; end if;
 if jsonb_array_length(p_lines) not between 1 and 3 or exists(
  select 1 from jsonb_array_elements(p_lines) e group by e->>'brewery' having count(*)>1
 ) then raise exception 'Invalid or repeated brewery counts' using errcode='22023'; end if;
 for line in select value from jsonb_array_elements(p_lines) loop
  code:=line->>'brewery';
  if code is null or code not in ('NB','IB','GN') or jsonb_typeof(line->'quantity') is distinct from 'number'
   or coalesce(line->>'quantity','') !~ '^[0-9]{1,10}$'
   or (line->>'revision' is not null and (line->>'revision') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
  then raise exception 'Enter a whole crate quantity' using errcode='22023'; end if;
  if (line->>'quantity')::numeric>2147483647 then raise exception 'Crate quantity is too large' using errcode='22023'; end if;
  requested:=(line->>'quantity')::integer;
  expected:=(line->>'revision')::uuid;
  select c.quantity,c.revision into prior from private.depot_opening_brewery_empties c
   where c.business_id=p_business_id and c.brewery=code for update;
  if prior.revision is distinct from expected then raise exception 'Count changed in another tab' using errcode='40001'; end if;
  if prior.revision is null then
   insert into private.depot_opening_brewery_empties(business_id,brewery,quantity,counted_by)
   values(p_business_id,code,requested,auth.uid());
  elsif prior.quantity is distinct from requested then
   update private.depot_opening_brewery_empties c set quantity=requested,revision=gen_random_uuid(),
    counted_by=auth.uid(),counted_at=clock_timestamp() where c.business_id=p_business_id and c.brewery=code;
  end if;
 end loop;
 return public.read_opening_brewery_empties(p_business_id);
end;
$save$;
revoke all on function public.save_opening_brewery_empties(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_opening_brewery_empties(uuid,jsonb) to authenticated;
commit;
