-- Disposable storage rehearsal only. This is NOT a production migration.
-- Writers and readers still assume whole naira; releasing only this change
-- would not make the app safe for kobo. Keep prices/deposits and counts in
-- their existing units, do not rewrite a receipt or add client privileges.
-- Caller applies within an explicit transaction.
set local lock_timeout = '2s';

alter table public.sales
  alter column total_amount type numeric using total_amount::numeric,
  alter column paid_amount type numeric using paid_amount::numeric,
  add constraint sales_amount_exact_kobo check (
    total_amount between 0 and 2147483647
    and paid_amount between 0 and total_amount
    and total_amount = trunc(total_amount, 2)
    and paid_amount = trunc(paid_amount, 2)
  );

alter table public.sale_items
  alter column line_total type numeric using line_total::numeric,
  add constraint sale_items_line_exact_kobo check (
    line_total between 0 and 2147483647 and line_total = trunc(line_total, 2)
  );

alter table public.sale_tender_legs
  alter column sale_amount type numeric using sale_amount::numeric,
  alter column old_debt_amount type numeric using old_debt_amount::numeric,
  add constraint sale_tender_legs_amount_exact_kobo check (
    sale_amount >= 0 and old_debt_amount >= 0
    and sale_amount + old_debt_amount between 0 and 2147483647
    and sale_amount = trunc(sale_amount, 2)
    and old_debt_amount = trunc(old_debt_amount, 2)
  );

alter table public.money_owed
  alter column amount type numeric using amount::numeric,
  add constraint money_owed_exact_kobo check (
    amount between 0 and 2147483647 and amount = trunc(amount, 2)
  );

alter table public.customer_payments
  alter column amount type numeric using amount::numeric,
  alter column owed_after type numeric using owed_after::numeric,
  add constraint customer_payments_amount_exact_kobo check (
    amount between 0 and 2147483647 and owed_after between 0 and 2147483647
    and amount = trunc(amount, 2) and owed_after = trunc(owed_after, 2)
  );
