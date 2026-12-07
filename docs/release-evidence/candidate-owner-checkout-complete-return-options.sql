-- Release candidate only. Read-only checkout options; never authorizes a write.
-- The sale transaction rechecks publication, physical bottles and stock identity.
create function public.owner_checkout_complete_return_options(p_business_id uuid,p_owed_products uuid[])
returns jsonb
language plpgsql stable security definer set search_path = ''
as $function$
declare
 v_owner uuid:=auth.uid();
 v_version integer;
 v_options jsonb;
begin
 if v_owner is null or not exists (
   select 1 from private.business_memberships m
   where m.user_id=v_owner and m.business_id=p_business_id and m.member_kind='owner' and m.status='active'
 ) or public.can_record_business_sale(p_business_id) is distinct from true then
   raise exception 'This depot checkout is not available.' using errcode='42501';
 end if;
 if p_owed_products is null or array_ndims(p_owed_products) is distinct from 1
    or cardinality(p_owed_products) not between 1 and 100
    or array_position(p_owed_products,null::uuid) is not null then
   raise exception 'Check the drinks in this sale.' using errcode='22023';
 end if;
 select max(version) into v_version
 from private.crate_reference_releases
 where published_at<=statement_timestamp();
 with eligible as (
   select p.id owed_id,p.name owed_name,p.size owed_size,offered.catalogue_id offered_id,
     i.id incoming_id,i.name incoming_name,t.pockets incoming_pockets,w.pockets outgoing_pockets,
     k.stock_key,k.display_name offered_name
   from public.products p
   join private.depot_drink_reference_links d
     on (d.business_id,d.product_id,d.version,d.catalogue_id)=(p.business_id,p.id,v_version,p.catalogue_product_id)
   join private.crate_reference_drinks wanted on (wanted.version,wanted.catalogue_id)=(v_version,d.catalogue_id)
   join private.crate_reference_types w on (w.version,w.code)=(v_version,wanted.crate_code)
   join private.depot_crate_reference_links l
     on (l.business_id,l.crate_type_id,l.version,l.crate_code)=(p.business_id,p.crate_type_id,v_version,w.code)
   join public.crate_types c on (c.business_id,c.id)=(p.business_id,l.crate_type_id)
   join private.crate_reference_exchanges e on (e.version,e.wanted_set)=(v_version,wanted.exchange_group)
   join private.crate_reference_drinks offered on (offered.version,offered.exchange_group)=(v_version,e.brought_set)
   join private.crate_reference_types t on (t.version,t.code)=(v_version,offered.crate_code)
   join private.depot_crate_reference_links il on (il.business_id,il.version,il.crate_code)=(p.business_id,v_version,t.code)
   join public.crate_types i on (i.business_id,i.id)=(il.business_id,il.crate_type_id)
   cross join lateral private.shared_return_bottle_identity(p.business_id,v_version,offered.catalogue_id,i.id) k
   where p.business_id=p_business_id and p.id=any(p_owed_products)
     and p.is_active and p.bottles_returnable and nullif(btrim(p.bottle_type),'') is not null
     and not c.is_legacy and not i.is_legacy and p.bottles_per_crate=w.pockets
     and c.pocket_count=w.pockets and i.pocket_count=t.pockets and t.pockets<>w.pockets
     and t.pockets between 1 and 120 and w.pockets between 1 and 120
     and private.crate_reference_full_exchange(v_version,offered.catalogue_id,wanted.catalogue_id,t.code,
       array_fill(offered.catalogue_id,array[t.pockets]))
 ), presented as (
   select e.*,count(*) over (partition by owed_id,offered_name,incoming_name,incoming_pockets) same_label
   from eligible e
 )
 select coalesce(jsonb_agg(jsonb_build_object(
   'version',v_version,'owedProductId',owed_id,'offeredCatalogueId',offered_id,
   'crateTypeId',incoming_id,'incomingPockets',incoming_pockets,'outgoingPockets',outgoing_pockets,
   'compatibleBottleIds',jsonb_build_array(offered_id),
   'incomingStockKeys',jsonb_build_array(stock_key),
   'offeredLabel',offered_name,'owedLabel',concat_ws(' ',owed_name,nullif(btrim(owed_size),''))
 ) order by owed_id,offered_name,incoming_name),'[]'::jsonb)
 into v_options
 from presented where same_label=1;
 if jsonb_array_length(v_options)>100 then
   raise exception 'Too many return choices. Review fewer drinks at a time.' using errcode='22023';
 end if;
 return jsonb_build_object('businessId',p_business_id,'version',v_version,'options',v_options);
end;
$function$;
revoke all on function public.owner_checkout_complete_return_options(uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.owner_checkout_complete_return_options(uuid,uuid[]) to authenticated;
