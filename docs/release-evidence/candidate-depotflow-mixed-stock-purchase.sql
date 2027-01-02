-- Candidate: one owner purchase attempt, one receipt, first and stocked lines.
begin;
set local lock_timeout='2s';
set local statement_timeout='20s';
do $baseline$
begin
  if pg_catalog.md5(pg_get_functiondef('private.record_first_catalogue_purchase(uuid,uuid,uuid,date,integer,integer,integer,integer)'::regprocedure))
     <> '5503ad8410cac990b8516708d381dd82' then
    raise exception 'First catalogue purchase baseline changed; rebase and rehearse before applying';
  end if;
end
$baseline$;
-- Stable only for planned identities, scoped to depot/catalogue. The product
-- is still created only under the purchase attempt and its usual checks.
create function private.planned_purchase_product_id(depot uuid, catalogue uuid) returns uuid
language sql immutable strict set search_path='' as $id$
 select pg_catalog.md5('depotflow:planned-purchase:v1:'||depot::text||':'||catalogue::text)::uuid;
$id$;
revoke all on function private.planned_purchase_product_id(uuid,uuid) from public,anon,authenticated,service_role;
do $options$
declare s text:=pg_get_functiondef('private.first_catalogue_purchase_options(uuid)'::regprocedure);
 a text:=$anchor$'alreadySetUp',exists$anchor$;
begin
 if (length(s)-length(replace(s,a,'')))/length(a)<>1 then raise exception 'Purchase options baseline changed'; end if;
 execute replace(s,a,$more$
   'plannedProductId',case when r.bootstrap_code is distinct from 'medium-heineken20' then private.planned_purchase_product_id(p_business_id,p.id) end,
   'plannedCrateId',r.crate_id,
   'plannedCrateName',(select t.name from public.crate_types t where t.business_id=p_business_id and t.id=r.crate_id),
   'plannedEmptyCount',coalesce((select e.quantity from public.empty_crate_stock e where e.business_id=p_business_id and e.crate_type_id=r.crate_id),0),
   'alreadySetUp',exists$more$);
end
$options$;
CREATE FUNCTION private.prepare_catalogue_purchase_line(p_business_id uuid, p_request_id uuid, p_catalogue_id uuid, p_received_on date, p_full_crates integer, p_cost_per_crate integer, p_expected_units integer, p_full_empties_out integer, p_preferred_id uuid default null)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_actor uuid:=auth.uid();
 v_product public.products%rowtype;
 v_map record;
 v_crate uuid;
 v_sealed boolean;
 v_shared record;
 v_new uuid:=coalesce(p_preferred_id,pg_catalog.gen_random_uuid());
 v_previous private.stock_deliveries%rowtype;
 v_lines jsonb;
begin
 if v_actor is null or p_business_id is null
  or not coalesce(public.can_receive_business_stock(p_business_id),false) then
   raise exception 'Purchase is not available for this depot' using errcode='42501';
 end if;
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where b.id=p_business_id and b.status='active' and b.legacy_singleton is null
   and m.user_id=v_actor and m.member_kind='owner' and m.status='active' for share of m,b;
 if not found then raise exception 'Purchase is not available for this depot' using errcode='42501'; end if;
 if p_request_id is null or p_received_on is null
   or p_received_on>(now() at time zone 'Africa/Lagos')::date or p_received_on<date '0001-01-01'
   or p_full_crates is null or p_full_crates not between 1 and 100000
   or p_cost_per_crate is null or p_cost_per_crate not between 1 and 999999999
   or p_full_empties_out is distinct from 0 then
   raise exception 'Confirm the purchase quantity, actual cost, date and that no empties went out' using errcode='22023';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stock-delivery:'||p_business_id::text,0));
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 select * into v_map from private.first_catalogue_purchase_identity(p_business_id,p_catalogue_id);
 if not found or v_map.units is distinct from p_expected_units then raise exception 'No verified purchase pack for this catalogue drink' using errcode='22023'; end if;
 v_sealed:=coalesce(v_map.bootstrap_code in ('carton_cans','pack_bottles'),false);
 select * into v_previous from private.stock_deliveries where business_id=p_business_id and request_id=p_request_id;
 select * into v_product from public.products where business_id=p_business_id and catalogue_product_id=p_catalogue_id for update;
 if v_previous.request_id is null then
   if v_product.id is not null then raise exception 'This drink is already set up; find it in your purchase list' using errcode='22023'; end if;
   v_crate:=v_map.crate_id;
   if v_sealed then
     v_crate:=null;
   elsif v_crate is not null then
     perform 1 from public.crate_types ct where ct.id=v_crate and ct.business_id=p_business_id
        and not ct.is_legacy and ct.pocket_count=v_map.units and ct.empty_family=v_map.brewery for share;
     if not found then raise exception 'Physical crate changed; review this purchase' using errcode='22023'; end if;
   elsif left(v_map.bootstrap_code,7)='shared:' then
     select * into v_shared from private.depotflow_first_receiving_crate(p_business_id,p_catalogue_id) t
      where 'shared:'||t.code=v_map.bootstrap_code and t.units=v_map.units and t.family=v_map.brewery;
     if not found then raise exception 'Shared physical crate changed; review the purchase' using errcode='22023'; end if;
     v_crate:=pg_catalog.gen_random_uuid();
   elsif v_map.bootstrap_code='medium-heineken20' then
     if exists(select 1 from public.crate_types where business_id=p_business_id
         and (lower(btrim(name))='medium heineken crate' or variant=v_map.bootstrap_code)) then
        raise exception 'Verify this depot’s existing Medium Heineken crate first' using errcode='22023';
     end if;
     v_crate:=pg_catalog.gen_random_uuid();
   else
     raise exception 'No verified physical crate for this depot' using errcode='22023';
   end if;
   insert into private.first_purchase_product_context
    values(pg_catalog.txid_current(),v_actor,p_business_id,p_catalogue_id,v_crate,v_new,v_map.name,v_map.units,v_map.brewery);
   if v_map.crate_id is null and not v_sealed then
     if left(v_map.bootstrap_code,7)='shared:' then
       insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy)
         values(v_crate,p_business_id,v_shared.label,v_shared.family,v_shared.units,v_shared.code,false);
       insert into private.depot_crate_reference_links(business_id,crate_type_id,version,crate_code)
         values(p_business_id,v_crate,v_shared.reference_version,v_shared.code);
     else
       insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy)
         values(v_crate,p_business_id,'Medium Heineken crate','NB',20,'medium-heineken20',false);
     end if;
   end if;
   insert into public.products(id,business_id,catalogue_product_id,name,crate_type_id,bottles_per_crate,
     full_crate_price,bottles_returnable,bottle_type,empty_family,is_active,purchase_only,sealed_purchase_kind)
      values(v_new,p_business_id,p_catalogue_id,v_map.name,v_crate,v_map.units,0,not v_sealed,
        case when not v_sealed then v_map.name end,v_map.brewery,false,true,
        case when v_sealed then v_map.bootstrap_code end)
      returning * into v_product;
   insert into private.depot_drink_reference_links(business_id,product_id,version,catalogue_id)
    select p_business_id,v_product.id,d.version,d.catalogue_id
    from private.crate_reference_drinks d
    join private.depot_crate_reference_links l on l.business_id=p_business_id
      and l.crate_type_id=v_product.crate_type_id and l.crate_code=d.crate_code
    where d.catalogue_id=p_catalogue_id and d.receive_ready
      and d.version=(select max(version) from private.crate_reference_releases)
    on conflict (business_id,product_id) do nothing;
   delete from private.first_purchase_product_context where tx=pg_catalog.txid_current();
 end if;
 if v_product.id is null or v_product.bottles_per_crate<>v_map.units or v_product.bottles_returnable=v_sealed
   or (v_sealed and v_product.sealed_purchase_kind is distinct from v_map.bootstrap_code) then
   raise exception 'Purchase identity changed; reconcile the original receipt' using errcode='22023';
 end if;
 v_lines:=jsonb_build_array(jsonb_build_object('product_id',v_product.id,'crates',p_full_crates,
   'cost_per_crate',p_cost_per_crate,'expected_stock',0,'expected_empties',0,'bottles_per_crate',v_map.units,
   'crate_type_id',v_product.crate_type_id,'expects_empties',not v_sealed) ||
   case when v_sealed then '{}'::jsonb else pg_catalog.jsonb_build_object('full_crates_out',0) end);
 return v_lines->0;
end $function$
;
revoke all on function private.prepare_catalogue_purchase_line(uuid,uuid,uuid,date,integer,integer,integer,integer,uuid) from public,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION private.record_first_catalogue_purchase(p_business_id uuid, p_request_id uuid, p_catalogue_id uuid, p_received_on date, p_full_crates integer, p_cost_per_crate integer, p_expected_units integer, p_full_empties_out integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 return public.record_stock_delivery(p_business_id,p_request_id,p_received_on,
   pg_catalog.jsonb_build_array(private.prepare_catalogue_purchase_line(p_business_id,p_request_id,p_catalogue_id,
     p_received_on,p_full_crates,p_cost_per_crate,p_expected_units,p_full_empties_out)));
end
$function$;

create function private.record_mixed_stock_purchase(p_business_id uuid,p_request_id uuid,p_received_on date,p_lines jsonb)
returns jsonb language plpgsql security definer set search_path='' as $mixed$
declare
 j jsonb;
 normalized jsonb:='[]';
 staged jsonb;
begin
 if auth.uid() is null or p_business_id is null or not coalesce(public.can_receive_business_stock(p_business_id),false) then
   raise exception 'Purchase is not available for this depot' using errcode='42501';
 end if;
 if jsonb_typeof(p_lines) is distinct from 'array' then
   raise exception 'Purchase lines must be an array' using errcode='22023';
 end if;
 if jsonb_array_length(p_lines) not between 1 and 100 then
   raise exception 'Check purchase line count' using errcode='22023';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stock-delivery:'||p_business_id::text,0));
 for j in select value from jsonb_array_elements(p_lines) loop
   if jsonb_typeof(j) is distinct from 'object' then
     raise exception 'Invalid purchase line' using errcode='22023';
   end if;
   if j ? 'catalogue_id' then
     if (j->>'product_id')::uuid is distinct from private.planned_purchase_product_id(p_business_id,(j->>'catalogue_id')::uuid) then
       raise exception 'Planned drink identity changed' using errcode='22023';
     end if;
     staged:=private.prepare_catalogue_purchase_line(p_business_id,p_request_id,(j->>'catalogue_id')::uuid,p_received_on,
       (j->>'crates')::integer,(j->>'cost_per_crate')::integer,(j->>'bottles_per_crate')::integer,0,(j->>'product_id')::uuid);
     if staged->>'product_id' is distinct from j->>'product_id'
         or (j->>'crate_type_id' is not null and staged->>'crate_type_id' is distinct from j->>'crate_type_id')
         or (staged->>'expects_empties')::boolean is distinct from (j->>'expects_empties')::boolean
         or (j->>'expected_stock')::integer is distinct from 0 then
       raise exception 'The planned drink changed. Review again.' using errcode='22023';
     end if;
     if (staged->>'expects_empties')::boolean and j->>'full_crates_out' is null then
       raise exception 'Enter the actual number of full empties sent' using errcode='22023';
     end if;
     if coalesce((j->>'full_crates_out')::integer,0)<>0 or coalesce((j->>'expected_empties')::integer,0)<>0 then
       if not (j ? 'full_crates_out' and j ? 'expected_empties')
          or (j->>'full_crates_out')::integer not between 1 and (j->>'crates')::integer
          or (j->>'expected_empties')::integer < (j->>'full_crates_out')::integer
          or j->>'expected_empties' is null or j->>'full_crates_out' is null
          or (staged->>'expects_empties')::boolean is distinct from true
          or j->>'crate_type_id' is null or staged->>'crate_type_id' is null then
         raise exception 'Verify the exact outgoing crate and count' using errcode='22023';
       end if;
       staged:=staged||jsonb_build_object('full_crates_out',(j->>'full_crates_out')::integer,
                                        'expected_empties',(j->>'expected_empties')::integer);
     end if;
     if j - array['catalogue_id','product_id','crate_type_id','expects_empties','expected_stock','crates','cost_per_crate','bottles_per_crate','full_crates_out','expected_empties'] <> '{}'::jsonb then
       raise exception 'Unsupported first-purchase entry' using errcode='22023';
     end if;
     normalized:=normalized||jsonb_build_array(staged);
   else
     if (j->>'expects_empties')::boolean and (j->>'crates')::numeric>0
        and j->>'full_crates_out' is null then
       raise exception 'Enter the actual number of full empties sent' using errcode='22023';
     end if;
     normalized:=normalized||jsonb_build_array(j);
   end if;
 end loop;
 return public.record_stock_delivery(p_business_id,p_request_id,p_received_on,normalized);
end
$mixed$;
revoke all on function private.record_mixed_stock_purchase(uuid,uuid,date,jsonb) from public,anon,authenticated,service_role;

do $attempt$
declare
  s text:=pg_get_functiondef('public.commit_stock_delivery_attempt(uuid,uuid)'::regprocedure);
  a text:='  return public.record_stock_delivery(p_business_id,p_request_id,row.received_on,row.lines);';
begin
  if (length(s)-length(replace(s,a,'')))/length(a)<>1 then raise exception 'Purchase recovery baseline changed'; end if;
  execute replace(s,a,$change$  if exists(select 1 from jsonb_array_elements(row.lines) l where l ? 'catalogue_id') then
    return private.record_mixed_stock_purchase(p_business_id,p_request_id,row.received_on,row.lines);
  end if;
  return public.record_stock_delivery(p_business_id,p_request_id,row.received_on,row.lines);$change$);
end
$attempt$;
-- Bind inactive purchase-only receiving to the exact
-- verified line from the consolidated writer, never a caller-set setting.

do $patch$
declare
  s text;
  a text;
begin
 s:=pg_get_functiondef('public.receive_business_stock(uuid,uuid,uuid,numeric,integer,integer,integer,uuid,date)'::regprocedure);
 a:='where id=p_product_id and business_id=p_business_id and is_active is true';
 if (length(s)-length(replace(s,a,'')))/length(a)<>1 then raise exception 'Exact receiving guard drift'; end if;
 execute replace(s,a,$new$where id=p_product_id and business_id=p_business_id and (is_active is true or
     (purchase_only and not is_active and exists(select 1 from private.purchase_only_receive_boundary x
       where x.tx=pg_catalog.txid_current() and x.actor_id=auth.uid() and x.business_id=p_business_id
         and x.product_id=p_product_id and x.request_id=p_request_id and x.crate_id=p_expected_crate_type_id
         and x.added=p_crates*p_expected_bottles_per_crate and x.stock_after=p_expected_stock+x.added)))$new$);
 s:=pg_get_functiondef('public.record_stock_delivery(uuid,uuid,date,jsonb)'::regprocedure);
 a:='        v_move:=public.receive_business_stock(v_id,v_line_uuid,v_item.product_id,v_exact,';
 if (length(s)-length(replace(s,a,'')))/length(a)<>1 then raise exception 'Exact receiving entry drift'; end if;
 s:=replace(s,a,$new$        insert into private.purchase_only_receive_boundary(tx,actor_id,business_id,product_id,request_id,crate_id,added,stock_after)
         select pg_catalog.txid_current(),v_actor,v_id,v_item.product_id,v_line_uuid,v_item.crate_type_id,
           (v_exact::bigint*v_item.bottles_per_crate)::integer,
           (v_item.expected_stock+v_exact::bigint*v_item.bottles_per_crate)::integer
         from public.products p where p.id=v_item.product_id and p.business_id=v_id and p.purchase_only and not p.is_active;
        v_move:=public.receive_business_stock(v_id,v_line_uuid,v_item.product_id,v_exact,$new$);
 a:='      if v_move->>''stock_after'' is null or v_move->>''empties_after'' is null then';
 if (length(s)-length(replace(s,a,'')))/length(a)<>1 then raise exception 'Exact receiving exit drift'; end if;
 execute replace(s,a,$new$      delete from private.purchase_only_receive_boundary where tx=pg_catalog.txid_current();
      if v_move->>'stock_after' is null or v_move->>'empties_after' is null then$new$);
end
$patch$;


commit;
