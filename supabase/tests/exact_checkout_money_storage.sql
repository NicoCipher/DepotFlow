-- Only run on a disposable database. Rehearse the real schema conversion,
-- then exclusively use temporary fixture tables with the migrated checks.
begin;
\ir ../../docs/release-evidence/candidate-exact-checkout-money-storage.sql

create temp table exact_due_fixture (like public.money_owed including defaults including constraints);
create temp table exact_tender_fixture (like public.sale_tender_legs including defaults including constraints);

insert into exact_due_fixture(customer_id, amount) values
  ('af100000-0000-4000-8000-000000000001', 9500),
  ('af100000-0000-4000-8000-000000000002', 1158.33);

insert into exact_tender_fixture(sale_id,method,sale_amount,old_debt_amount) values
  ('af100000-0000-4000-8000-000000000011', 'cash', 10000, 0),
  ('af100000-0000-4000-8000-000000000011', 'transfer', 1158.33, 0);

do $$
begin
  if (select sum(amount) from exact_due_fixture) is distinct from 10658.33::numeric then
    raise exception 'Existing whole-naira and new kobo balances must sum exactly.';
  end if;
  if (select sum(sale_amount) from exact_tender_fixture) is distinct from 11158.33::numeric then
    raise exception 'Tender amounts must preserve all kobo.';
  end if;
  begin
    insert into exact_due_fixture(customer_id, amount) values ('af100000-0000-4000-8000-000000000003', 1158.333);
    raise exception 'Fractional kobo was silently approximated.';
  exception when check_violation then null;
  end;
  begin
    update exact_tender_fixture set sale_amount = 'NaN'::numeric where method = 'cash';
    raise exception 'Invalid numeric payment was accepted.';
  exception when check_violation then null;
  end;
  if has_table_privilege('authenticated', 'public.sales', 'INSERT')
     or has_table_privilege('authenticated', 'public.sale_tender_legs', 'INSERT')
     or has_column_privilege('authenticated', 'public.money_owed', 'amount', 'UPDATE') then
    raise exception 'The kobo candidate must not grant new financial write access.';
  end if;
end;
$$;
rollback;
