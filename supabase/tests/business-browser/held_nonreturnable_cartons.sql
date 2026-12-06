-- DISPOSABLE REHEARSAL ONLY. This file is never a deployment migration.
-- The harness supplies the transaction-local opt-in and rolls everything back.
do $$ begin
  if current_setting('depotflow.carton_rehearsal',true) is distinct from 'disposable-only' then
    raise exception 'Carton experiment requires an explicitly disposable database';
  end if;
end $$;

-- Being nonreturnable alone is not a carton classification: several existing
-- products with no returnable bottles still use real crates.
alter table public.products add column held_packaging_kind text not null default 'crate';
alter table public.products alter column crate_type_id drop not null;
alter table public.products add constraint held_explicit_packaging check (
  (held_packaging_kind='crate' and crate_type_id is not null)
  or (held_packaging_kind='carton_cans' and business_id is not null and crate_type_id is null
      and crate_type is null and empty_family is null and not bottles_returnable and bottle_type is null
      and half_crate_price is null and quarter_crate_price is null)
);
alter table public.sale_items alter column crate_type_id drop not null;
alter table public.sale_items add constraint held_carton_no_empties check (
  crate_type_id is not null
  or (not bottles_returnable and crate_type is null and bottle_type is null
      and crates_out=0 and crates_returned=0 and bottles_returned=0)
);

-- Reuse the production opening-stock writer; only this test's publication
-- adapter materializes carton-specific identity. It accepts no pack, count,
-- or price values supplied by the caller. A nullable loose price stays null.
create function public.held_stage_carton(p_business_id uuid, p_catalogue_id uuid,p_review_token text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_selection jsonb; v_draft jsonb; v_raw jsonb;
 v_day date:=(now() at time zone 'Africa/Lagos')::date;
 r record; v_plan jsonb; v_token text; v_previous jsonb; v_product uuid;
begin
  perform 1 from private.businesses b join private.business_memberships m on m.business_id=b.id
   where b.id=p_business_id and b.status='setup' and b.legacy_singleton is null
     and m.user_id=v_actor and m.status='active' and m.member_kind='owner' for share of m for update of b;
  if not found then raise exception 'Owner only' using errcode='42501'; end if;
  if not exists (select from private.business_sales_gate where singleton and not enabled)
     or not exists (select from private.legacy_write_scope_gate where singleton and enabled) then
    raise exception 'Setup only' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
  select result into v_previous from private.held_carton_receipts
    where business_id=p_business_id and catalogue_id=p_catalogue_id and actor_id=v_actor
      and review_token=p_review_token;
  if found then return v_previous; end if;
  if exists(select from public.products where business_id=p_business_id and catalogue_product_id=p_catalogue_id)
    then raise exception 'A product already exists' using errcode='22023'; end if;

  v_selection:=public.read_depot_opening_drink_selection(p_business_id);
  v_draft:=public.read_depot_opening_price_drafts(p_business_id);
  v_raw:=public.read_depot_bulk_drink_counts(p_business_id);
  select p.name, pack.units, c->>'editRevision' revision, d->>'revision' price_revision,
         (c->>'fullCrates')::integer full_packs,(c->>'looseBottles')::integer loose_cans,
         (d->>'selling')::integer selling,(d->>'loose')::integer loose_selling,(d->>'cost')::integer cost
   into r
   from private.depot_opening_count_packs pack join public.product_catalogue p on p.id=pack.catalogue_id
   cross join lateral jsonb_array_elements(v_draft->'rows') d
   cross join lateral jsonb_array_elements(v_raw) c
   where pack.catalogue_id=p_catalogue_id and pack.kind='carton_cans'
    and (p.name,p.manufacturer) in (('Amstel Can','NB'),('Malta Can','GN'))
    and coalesce((v_selection->'ids') ? p_catalogue_id::text,false)
    and v_selection->>'revision'=v_draft->>'selectionRevision'
    and d->>'id'=p_catalogue_id::text and c->>'catalogueId'=p_catalogue_id::text
    and c->>'ready'='true' and c->>'needsMappingReview'='false'
    and c->>'countPackKind'='carton_cans' and (c->>'pockets')::integer=pack.units
    and c->>'fullCrates' is not null and c->>'looseBottles' is not null
    and d->>'kind'='carton_cans' and (d->>'units')::integer=pack.units
    and d->>'needsReview'='false' and d->>'basisChanged'='false'
    and (d->>'selling')::integer>0
    and (d->>'loose' is null or (d->>'loose')::integer>0);
  if not found then return jsonb_build_object('state','blocked'); end if;

  v_plan:=jsonb_build_object('business',p_business_id,'sku',p_catalogue_id,'selectionRevision',v_selection->>'revision',
    'pack',r.units,'effectiveOn',v_day,'cost',r.cost,'full',r.full_packs,'loose',r.loose_cans,'price',r.selling,'loosePrice',r.loose_selling,
    'countRevision',r.revision,'priceRevision',r.price_revision);
  v_token:=encode(sha256(convert_to(v_plan::text,'UTF8')),'hex');
  if p_review_token is null then return v_plan || jsonb_build_object('state','ready','reviewToken',v_token); end if;
  if p_review_token is distinct from v_token then raise exception 'Opening changed; review again' using errcode='40001'; end if;

  insert into public.products(business_id,catalogue_product_id,name,held_packaging_kind,bottles_per_crate,
    full_crate_price,bottle_price,bottles_returnable,crate_type_id)
    values(p_business_id,p_catalogue_id,r.name,'carton_cans',r.units,r.selling,r.loose_selling,false,null)
    returning id into v_product;
  perform public.record_business_physical_opening(p_business_id,gen_random_uuid(),'drink',v_product::text,
    r.full_packs,r.loose_cans,r.units,v_day);
  if (select total_bottles from public.stock where product_id=v_product and business_id=p_business_id)
     is distinct from r.full_packs::bigint*r.units+r.loose_cans then
    raise exception 'Carton stock did not match the reviewed count' using errcode='23514';
  end if;
  if r.cost is not null then
    perform public.record_business_buying_cost(p_business_id,gen_random_uuid(),p_catalogue_id,
      r.cost,v_day);
  end if;
  v_previous:=v_plan||jsonb_build_object('state','posted','productId',v_product);
  insert into private.held_carton_receipts values(p_business_id,p_catalogue_id,v_actor,v_token,v_previous);
  return v_previous;
end $$;
revoke all on function public.held_stage_carton(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.held_stage_carton(uuid,uuid,text) to authenticated;

create table private.held_carton_receipts (
 business_id uuid not null references private.businesses(id),
 catalogue_id uuid not null references public.product_catalogue(id),
 actor_id uuid not null references auth.users(id),
 review_token text not null,
 result jsonb not null,
 primary key(business_id,catalogue_id)
);
alter table private.held_carton_receipts enable row level security;
revoke all on private.held_carton_receipts from public,anon,authenticated,service_role;

-- This is deliberately NOT a production rewrite. In the disposable database
-- only, keep the actual tenant checkout writer and test the changes it would
-- need for the two carton variants. Review SQL and client changes together
-- before considering promotion.
do $patch$
declare
 v text:=pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure);
 crate_default text:='    v_crates_out:=coalesce((v_line->>''cratesTaken'')::integer,v_crates);';
 physical_crate text:='    if v_crates>0 then';
 quantity_anchor text:='    if (v_fraction::numeric*v_product.bottles_per_crate)%4<>0';
 no_empties text:=$code$
    if v_product.held_packaging_kind='carton_cans'
       and (v_crates_out<>0 or v_return_crates<>0 or v_return_bottles<>0
         or v_fraction<>0 or v_eighths<>0 or coalesce(v_line->'emptyDecisions','[]'::jsonb)<>'[]'::jsonb) then
      raise exception using errcode='22023',message='Cartons do not accept crate or bottle returns or partial crate prices.';
    end if;
$code$;
begin
 if (length(v)-length(replace(v,crate_default,'')))/length(crate_default)<>2
    or (length(v)-length(replace(v,physical_crate,'')))/length(physical_crate)<>1
    or (length(v)-length(replace(v,quantity_anchor,'')))/length(quantity_anchor)<>1
 then raise exception 'Checkout writer drift; review this experiment before applying it'; end if;
 v:=replace(v,crate_default,$default$
    v_crates_out:=coalesce((v_line->>'cratesTaken')::integer,case when v_product.held_packaging_kind='carton_cans' then 0 else v_crates end);
$default$);
 v:=replace(v,physical_crate,$physical$    if v_crates>0 and v_product.held_packaging_kind='crate' then$physical$);
 v:=replace(v,quantity_anchor,no_empties||quantity_anchor);
 execute v;
end
$patch$;
