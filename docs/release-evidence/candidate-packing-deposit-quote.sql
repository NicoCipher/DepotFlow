-- Draft server-side quote only; no payment, ledger, refund or app changes.
-- For a future paid checkout, call inside the same sale transaction immediately
-- before recording its paid deposit, not as a replacement for that write.
begin;
create function private.resolve_packing_deposit_quote(
  p_business uuid, p_expected_revision bigint, p_selection jsonb
) returns jsonb language plpgsql volatile set search_path = ''
as $packing_quote$
declare
  v_selection jsonb;
  v_item jsonb;
  v_terms jsonb;
  v_rate jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_id uuid;
  v_units integer;
  v_unit_amount integer;
  v_total bigint := 0;
begin
  if private.business_sale_write_allowed(p_business, auth.uid()) is distinct from true then
    raise exception 'Packing deposit unavailable' using errcode = '42501';
  end if;
  if p_expected_revision is null or p_expected_revision < 1 then
    raise exception 'Review the packing crate deposit rates' using errcode = '22023';
  end if;
  v_selection := private.canonical_packing_selection(p_selection);

  -- Match the existing deposit-rate authority. The same business row locks
  -- against an owner publishing new terms, and exact crate rows lock against
  -- physical reconfiguration. A name or brewery comparison is insufficient.
  perform 1 from private.businesses where id=p_business and status='active' for share;
  if not found then raise exception 'Packing deposit unavailable' using errcode = '42501'; end if;
  v_terms := private.owner_depot_deposit_terms(p_business);
  if v_terms->>'revision' is distinct from p_expected_revision::text then
    raise exception 'Packing deposit rates changed. Review the sale again.' using errcode = '40001';
  end if;
  for v_item in select value from jsonb_array_elements(v_selection) loop
    v_id := (v_item->>'crateTypeId')::uuid;
    v_units := (v_item->>'quantity')::integer;
    select rate into v_rate from jsonb_array_elements(v_terms->'crates') rate
      where rate->>'crateTypeId'=v_id::text;
    v_unit_amount := (v_rate->>'crateOnlyAmount')::integer;
    if v_unit_amount is null or v_unit_amount < 1 then
      raise exception 'Set the crate-only deposit for this packing crate' using errcode = '22023';
    end if;
    perform 1 from public.crate_types
      where business_id=p_business and id=v_id and not is_legacy
        and pocket_count::text=v_rate->>'pockets'
        and md5(jsonb_build_array(pocket_count,empty_family,variant)::text)
          =v_rate->>'physicalIdentity' for share;
    if not found then
      raise exception 'Packing crate changed. Review the deposit.' using errcode = '40001';
    end if;
    v_total := v_total + v_unit_amount::bigint * v_units;
    if v_total > 2147483647 then
      raise exception 'Packing crate deposit is too large' using errcode = '22023';
    end if;
    v_lines := v_lines || jsonb_build_array(v_item || jsonb_build_object(
      'unitAmount',v_unit_amount,'amount',v_unit_amount::bigint*v_units));
  end loop;
  return jsonb_build_object('termsRevision',p_expected_revision,'amount',v_total,'crates',v_lines);
end;
$packing_quote$;
revoke all on function private.resolve_packing_deposit_quote(uuid,bigint,jsonb)
  from public, anon, authenticated, service_role;
commit;
