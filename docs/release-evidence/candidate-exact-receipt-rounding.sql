-- Disposable candidate. The sale writer alone records rounding evidence.
-- No historical backfill or grants to write the metadata.
create table private.exact_receipt_rounding (
  sale_id uuid primary key,
  business_id uuid not null,
  price_version text not null check (price_version = 'exact-naira10-up-v3'),
  subtotal_kobo bigint not null check (subtotal_kobo between 0 and 214748364700),
  rounding_kobo integer not null check (rounding_kobo between 0 and 1000),
  foreign key (business_id,sale_id) references public.sales(business_id,id),
  check (mod(subtotal_kobo + rounding_kobo, 1000) = 0)
);
alter table private.exact_receipt_rounding enable row level security;
revoke all on private.exact_receipt_rounding from public, anon, authenticated, service_role;

-- Keep the original token authorization, payment branch and legacy response
-- shape. In tandem with the deposit verifier the same stable final hook is used.
do $install$
declare
  definition text := pg_get_functiondef('public.verify_receipt(uuid)'::regprocedure);
  anchor constant text := $before$  where s.verification_token=p_token;

  return v_result;$before$;
begin
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor) <> 1
      or position($tag$'kind', 'sale'$tag$ in definition) = 0 then
    raise exception 'Saved receipt verifier changed; review rounding before rehearsal.';
  end if;
  execute replace(definition,anchor,$after$  where s.verification_token=p_token;

  if v_result is not null then
    v_result := v_result || coalesce((
      select jsonb_build_object('pricing', jsonb_build_object(
        'version',r.price_version,'subtotalKobo',r.subtotal_kobo::text,'roundingKobo',r.rounding_kobo::text))
      from public.sales s join private.exact_receipt_rounding r
        on r.sale_id=s.id and r.business_id=s.business_id
      where s.verification_token=p_token
    ),'{}'::jsonb);
  end if;
  return v_result;$after$);
end;
$install$;
