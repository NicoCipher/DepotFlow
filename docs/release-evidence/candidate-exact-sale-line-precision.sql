-- Disposable candidate: receipt line amounts retain exact display kobo.
-- Sale totals, tenders, debts and deposits stay in whole naira. Do not apply
-- this table type change on production without a separate rollout review.
alter table public.sale_items
  alter column line_total type numeric using line_total::numeric,
  add constraint sale_items_line_exact_kobo check (
    line_total between 0 and 2147483647 and line_total = trunc(line_total, 2)
  );
