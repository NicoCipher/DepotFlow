-- ROLLBACK-ONLY: keep physical returns, but do not credit ordinary debt
-- against pieces still reserved by a different sale's refundable deposit.
begin;
create function private.deposit_reserved_empty_units(
 depot uuid, customer uuid, empty_kind text, empty_type text
) returns bigint language sql stable security invoker set search_path='' as $units$
 select coalesce(sum(greatest(0, (v.piece->>'quantity')::bigint *
   case when empty_kind='bottle' and v.piece->>'kind'='complete-set'
     then (v.piece->>'pockets')::bigint else 1 end -
   (select coalesce(sum(case when empty_kind='crate' then i.crates else i.bottles end)::bigint,0)
    from private.deposit_return_intakes i
    where i.business_id=l.business_id and i.sale_id=l.sale_id
      and i.product_id::text=v.piece->>'productId' and i.kind=v.piece->>'kind'))),0)::bigint
 from private.sale_deposit_liabilities l
 join public.sales s on s.business_id=l.business_id and s.id=l.sale_id
 cross join lateral jsonb_array_elements(l.components) v(piece)
 where l.business_id=depot and s.customer_id=customer and (
   (empty_kind='crate' and v.piece->>'kind' in ('complete-set','bare-crate') and v.piece->>'crateTypeId'=empty_type)
   or (empty_kind='bottle' and v.piece->>'kind' in ('complete-set','loose-bottle') and v.piece->>'bottleType'=empty_type)
 );
$units$;
revoke all on function private.deposit_reserved_empty_units(uuid,uuid,text,text)
 from public,anon,authenticated,service_role;

do $protect$
declare
 bottles text:=pg_get_functiondef('private.record_customer_empty_intake(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb)'::regprocedure);
 crates text:=pg_get_functiondef('private.record_customer_return_v2_with_crate(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,uuid,integer,integer)'::regprocedure);
 bottle_hook text:='    insert into private.customer_empty_intake_bottle_context values';
 crate_hook text:='  if current_qty is distinct from expected then raise exception ''The crate balance changed'' using errcode=''40001''; end if;';
begin
 if (length(bottles)-length(replace(bottles,bottle_hook,'')))/length(bottle_hook)<>1
  or (length(crates)-length(replace(crates,crate_hook,'')))/length(crate_hook)<>1
  then raise exception 'The reviewed ordinary-return writers changed'; end if;
 execute replace(bottles,bottle_hook,$guard$    if qty>greatest(0,owed-private.deposit_reserved_empty_units(p_business_id,p_customer_id,'bottle',bottle)) then
      raise exception 'Check the original deposit receipt for these bottles' using errcode='40001';
    end if;
$guard$||bottle_hook);
 execute replace(crates,crate_hook,crate_hook||$guard$
  if apply_count>greatest(0,current_qty-private.deposit_reserved_empty_units(d,c,'crate',crate::text)) then
    raise exception 'Check the original deposit receipt for these crates' using errcode='40001';
  end if;$guard$);
end $protect$;
rollback;
