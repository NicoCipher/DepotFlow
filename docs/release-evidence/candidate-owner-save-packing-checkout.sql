-- Production-shaped candidate. Do not include in a production migration.
-- Installation alone never creates a packing gate row or enrolls a depot.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.owner_save_no_deposit_packing_checkout(
 p_business uuid,p_request uuid,p_customer uuid,p_date date,p_paid numeric,p_method text,
 p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,p_selection jsonb,
 p_empties_revision bigint default null,p_empties_received integer default null,
 p_empties_method text default null,p_tenders jsonb default null,
 p_opening_balance integer default null,p_paid_old integer default null,p_old_method text default null
) returns jsonb language sql volatile security definer set search_path='' as $save$
 select private.save_scoped_no_deposit_packing(p_business,p_request,p_customer,p_date,p_paid,p_method,
  p_lines,p_returned_crates,p_returned_bottles,p_selection,
  p_empties_revision,p_empties_received,p_empties_method,p_tenders,p_opening_balance,p_paid_old,p_old_method)
$save$;

create function public.owner_save_paid_packing_checkout(
 p_business uuid,p_request uuid,p_customer uuid,p_date date,p_paid numeric,p_method text,
 p_lines jsonb,p_returned_crates jsonb,p_returned_bottles jsonb,p_selection jsonb,
 p_revision bigint,p_received integer,p_deposit_method text,
 p_empties_revision bigint default null,p_empties_received integer default null,
 p_empties_method text default null,p_tenders jsonb default null,
 p_opening_balance integer default null,p_paid_old integer default null,p_old_method text default null
) returns jsonb language sql volatile security definer set search_path='' as $save$
 select private.save_scoped_paid_packing(p_business,p_request,p_customer,p_date,p_paid,p_method,
  p_lines,p_returned_crates,p_returned_bottles,p_selection,p_revision,p_received,p_deposit_method,
  p_empties_revision,p_empties_received,p_empties_method,p_tenders,p_opening_balance,p_paid_old,p_old_method)
$save$;

revoke all on function public.owner_save_no_deposit_packing_checkout(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,jsonb,integer,integer,text),
 public.owner_save_paid_packing_checkout(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,bigint,integer,text,jsonb,integer,integer,text)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_save_no_deposit_packing_checkout(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,jsonb,integer,integer,text),
 public.owner_save_paid_packing_checkout(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,bigint,integer,text,jsonb,integer,integer,text)
 to authenticated;
commit;
