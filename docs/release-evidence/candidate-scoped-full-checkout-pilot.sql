-- Review candidate, not a migration. Install only after the full checkout stack.
-- Creates no active pilot. Both broad tenant gates must remain OFF.
begin;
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
commit;
