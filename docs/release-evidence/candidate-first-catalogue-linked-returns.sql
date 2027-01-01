-- Extend purchase admission only for exact existing crate links.
-- No products, purchases, prices, stock, crate types or balances are written.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';
do $extend$
declare
  target constant regprocedure := 'private.first_catalogue_purchase_identity(uuid,uuid)'::regprocedure;
  old_body text := pg_get_functiondef(target);
  old_rows constant text := '((''Life'',12,''nb12''))';
  new_rows constant text := '((''Life'',12,''nb12''),(''Big Ice'',12,''gn12''),(''Origin'',12,''gn12''),(''Radler'',20,''nb-radler20''))';
begin
  if (length(old_body)-length(replace(old_body,old_rows,'')))/length(old_rows) <> 1 then
    raise exception 'Purchase identity differs from the reviewed linked-crate resolver.';
  end if;
  if md5(old_body) <> '65f6ed56cec45338db3b591be3ed4709' then
    raise exception 'Purchase identity fingerprint changed.';
  end if;
  execute replace(old_body,old_rows,new_rows);
end;
$extend$;
commit;
