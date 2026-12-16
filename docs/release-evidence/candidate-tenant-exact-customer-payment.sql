-- Disposable candidate for paying an existing tenant debt to the kobo.
-- Keep current owner and tenant checks, request guards and immutable receipts.
-- After a future cutover this must stay compatible with existing kobo debts
-- even if accepting *new* exact-priced sales is paused.
do $payment_migration$
declare
  def text := pg_get_functiondef(
    'public.record_business_customer_payment(uuid,uuid,uuid,numeric,date,text)'::regprocedure);
  anchors constant text[] := array[
    '  v_owed integer;', '  v_new_owed integer;', 'p_amount<>trunc(p_amount)'];
  anchor text;
  affected integer;
begin
  foreach anchor in array anchors loop
    affected := (length(def)-length(replace(def,anchor,'')))/length(anchor);
    if affected <> 1 then raise exception 'Tenant customer-payment source changed; review before rehearsing.'; end if;
  end loop;
  affected := (length(def)-length(replace(def,'p_amount::integer','')))/length('p_amount::integer');
  if affected <> 4 then raise exception 'Tenant customer-payment money casts changed; review before rehearsing.'; end if;
  def := replace(def, '  v_owed integer;', '  v_owed numeric;');
  def := replace(def, '  v_new_owed integer;', '  v_new_owed numeric;');
  def := replace(def, 'p_amount<>trunc(p_amount)', 'p_amount<>trunc(p_amount,2)');
  def := replace(def, 'p_amount::integer', 'p_amount');
  execute def;
end;
$payment_migration$;
