-- Release candidate only: verify the amount and method of the original
-- refundable deposit using the existing receipt token. No customer ledger.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
do $install$
declare
 definition text:=pg_get_functiondef('public.verify_receipt(uuid)'::regprocedure);
 anchor text:=$anchor$    'account', s.account_receipt,$anchor$;
begin
 if md5(definition)<>'53f2f7d10b24528cc9ea011ffed952df'
   or (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
  raise exception 'Receipt verifier changed; review the deposit disclosure before installing';
 end if;
 execute replace(definition,anchor,anchor||$addition$
    'refundable_deposit', (select jsonb_build_object('amount',l.amount,'method',l.payment_method)
      from private.sale_deposit_liabilities l where l.business_id=s.business_id and l.sale_id=s.id),$addition$);
end $install$;
commit;
