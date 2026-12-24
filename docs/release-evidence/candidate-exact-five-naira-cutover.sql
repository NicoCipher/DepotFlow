-- Stage only after verifying the scoped versioned checkout baseline.
-- Do not update the active version, amounts, stock or historical receipts.
begin;
set local lock_timeout='2s';
set local statement_timeout='20s';

create function private.exact_checkout_five_naira_charge(p_ratios jsonb)
returns jsonb language plpgsql immutable security invoker set search_path=''
as $five$
declare ratio jsonb; n numeric; step numeric; line numeric; total numeric:=0; lines jsonb:='[]'::jsonb;
begin
  if jsonb_typeof(p_ratios) is distinct from 'array' or jsonb_array_length(p_ratios) not between 1 and 100 then
    raise exception using errcode='22023',message='Check sale amounts.';
  end if;
  for ratio in select value from jsonb_array_elements(p_ratios) loop
    if jsonb_typeof(ratio) is distinct from 'array' then
      raise exception using errcode='22023',message='Check sale amounts.';
    end if;
    if jsonb_array_length(ratio)<>2 or coalesce((ratio->>0) !~ '^[0-9]{1,50}$',true)
       or coalesce((ratio->>1) !~ '^[1-9][0-9]{0,11}$',true) then
      raise exception using errcode='22023',message='Check sale amounts.';
    end if;
    n:=(ratio->>0)::numeric;
    step:=(ratio->>1)::numeric*500;
    line:=div(n+step-1,step)*500;
    total:=total+line;
    if total>214748364700 then raise exception using errcode='22023',message='Sale total is too large.'; end if;
    lines:=lines||jsonb_build_array(line);
  end loop;
  return jsonb_build_object('totalKobo',total,'subtotalKobo',total,'roundingKobo',0,'lineKobo',lines);
end $five$;
revoke all on function private.exact_checkout_five_naira_charge(jsonb) from public,anon,authenticated,service_role;

do $stage$
declare
  gate_check text;
  receipt_version_check text;
  receipt_total_check text;
  checks integer;
  writer regprocedure:='private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure;
  issued regprocedure:=to_regprocedure('private.issued_crate_exact_pricing_ready(uuid,text,boolean)');
  source text:=pg_get_functiondef(writer);
  issued_source text;
  versions constant text:=$a$('exact-naira10-up-v3','exact-naira10-per-line-v4')$a$;
  version_choices constant text:=$a$('exact-naira10-up-v3','exact-naira10-per-line-v4','exact-naira5-per-line-v5')$a$;
  charge constant text:=$a$case when v_price_version='exact-naira10-per-line-v4'
      then private.exact_checkout_per_line_charge(v_exact_ratios)
      else private.exact_checkout_charge(v_exact_ratios) end$a$;
  next_charge constant text:=$a$case
      when v_price_version='exact-naira5-per-line-v5' then private.exact_checkout_five_naira_charge(v_exact_ratios)
      when v_price_version='exact-naira10-per-line-v4' then private.exact_checkout_per_line_charge(v_exact_ratios)
      else private.exact_checkout_charge(v_exact_ratios) end$a$;
  anchor text;
begin
  foreach anchor in array array[versions,charge] loop
    if (length(source)-length(replace(source,anchor,'')))/length(anchor)<>1 then
      raise exception 'Checkout writer differs from the reviewed version; no rounding change applied.';
    end if;
  end loop;

  select count(*), min(conname::text) into checks,gate_check
    from pg_constraint where conrelid='private.exact_checkout_gate'::regclass and contype='c'
    and pg_get_constraintdef(oid) like '%price_version%exact-naira10-up-v3%exact-naira10-per-line-v4%'
    and pg_get_constraintdef(oid) not like '%exact-naira5%';
  if checks<>1 then raise exception 'Unexpected checkout version constraint'; end if;
  select count(*), min(conname::text) into checks,receipt_version_check
    from pg_constraint where conrelid='private.exact_receipt_rounding'::regclass and contype='c'
    and pg_get_constraintdef(oid) like '%price_version%exact-naira10-up-v3%exact-naira10-per-line-v4%'
    and pg_get_constraintdef(oid) like '%rounding_kobo%';
  if checks<>1 then raise exception 'Unexpected receipt version constraint'; end if;
  select count(*), min(conname::text) into checks,receipt_total_check
    from pg_constraint where conrelid='private.exact_receipt_rounding'::regclass and contype='c'
    and pg_get_constraintdef(oid) like '%mod%subtotal_kobo%rounding_kobo%1000%';
  if checks<>1 then raise exception 'Unexpected receipt rounding constraint'; end if;

  execute format('alter table private.exact_checkout_gate drop constraint %I',gate_check);
  alter table private.exact_checkout_gate add constraint exact_checkout_gate_supported_version
    check(price_version in ('exact-naira10-up-v3','exact-naira10-per-line-v4','exact-naira5-per-line-v5'));
  execute format('alter table private.exact_receipt_rounding drop constraint %I, drop constraint %I',receipt_version_check,receipt_total_check);
  alter table private.exact_receipt_rounding add constraint exact_receipt_rounding_supported_version
    check(price_version='exact-naira10-up-v3' or
      (price_version in ('exact-naira10-per-line-v4','exact-naira5-per-line-v5') and rounding_kobo=0)),
    add constraint exact_receipt_rounding_charge_increment
    check(mod(subtotal_kobo+rounding_kobo,case when price_version='exact-naira5-per-line-v5' then 500 else 1000 end)=0);

  -- Preserve existing request replay, capture, lock order and stock/tender checks.
  execute replace(replace(source,versions,version_choices),charge,next_charge);
  if issued is not null then
    issued_source:=pg_get_functiondef(issued);
    if (length(issued_source)-length(replace(issued_source,versions,'')))/length(versions)<>1 then
      raise exception 'Issued-crate pricing differs from reviewed baseline; no rounding change applied.';
    end if;
    execute replace(issued_source,versions,version_choices);
  end if;
end $stage$;
commit;
