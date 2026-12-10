-- Infrastructure candidate only: restrict checkout to one explicitly named
-- pilot depot. Do not select a depot, enable the gate, or activate a business.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
lock table private.business_sales_gate in access exclusive mode;
do $require_disabled$
begin
 if not exists(select from private.business_sales_gate where singleton and not enabled) then
  raise exception 'Expected a disabled sales gate';
 end if;
 if md5(pg_get_functiondef(to_regprocedure(
      'private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)')))
      is distinct from '1e01d49aa0b5c6aa6cc48cf1e775441f'
   or md5(pg_get_functiondef(to_regprocedure('private.business_sale_write_allowed(uuid,uuid)')))
      is distinct from 'f83eaf65c57b23dc5bd834b573f6b790'
   or not exists(select from pg_trigger where tgrelid='public.sales'::regclass
      and tgname='reject_closed_business_sale_request' and tgenabled='O' and not tgisinternal)
 then raise exception 'Checkout baseline changed; re-review writer, preflight and recovery'; end if;
end $require_disabled$;

alter table private.business_sales_gate
  add column pilot_business_id uuid references private.businesses(id) on delete restrict,
  add constraint business_sales_must_be_scoped check (not enabled or pilot_business_id is not null);

do $scope_writer$
declare
  v text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
  anchor constant text:='perform 1 from private.business_sales_gate where enabled is true for share;';
begin
  if (length(v)-length(replace(v,anchor,'')))/length(anchor) <> 1 then
    raise exception 'Sale writer drifted; re-review the gate before release';
  end if;
  execute replace(v,anchor,
    'perform 1 from private.business_sales_gate where singleton is true and enabled is true and pilot_business_id=p_business_id for share;');
end;
$scope_writer$;

create or replace function private.business_sale_write_allowed(p_business_id uuid,p_actor uuid)
returns boolean language sql stable security definer set search_path=''
as $scope_preflight$
 select p_business_id is not null and p_actor is not null
   and exists(select 1 from private.legacy_write_scope_gate g where g.singleton and g.enabled)
   and exists(select 1 from private.business_sales_gate g
              where g.singleton and g.enabled and g.pilot_business_id=p_business_id)
   and exists(select 1 from private.business_memberships m
    join private.businesses b on b.id=m.business_id
    where m.business_id=p_business_id and m.user_id=p_actor and m.member_kind='owner'
      and m.status='active' and b.status='active' and b.legacy_singleton is null);
$scope_preflight$;

revoke all on function private.business_sale_write_allowed(uuid,uuid)
 from public,anon,authenticated,service_role;
commit;
