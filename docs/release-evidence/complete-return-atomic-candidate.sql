-- Isolated transaction candidate only; not a migration and not a public endpoint.
-- Requires the existing sale transaction, its frozen physical observation, and
-- the owner-write guard. The sale writer must reserve this set BEFORE calculating
-- normal returns, shortage/deposit and customer obligations. Never call after commit.
create table private.checkout_complete_return_proofs (
 business_id uuid not null, sale_id uuid not null, request_id uuid not null,
 saved_request jsonb not null, proof jsonb not null,
 primary key (business_id,sale_id),
 foreign key (business_id,sale_id) references public.sales(business_id,id)
);
revoke all on table private.checkout_complete_return_proofs from public,anon,authenticated,service_role;

create function private.post_single_complete_checkout_return(
 p_business_id uuid, p_sale_id uuid, p_request_id uuid
) returns jsonb
language plpgsql security invoker set search_path = ''
as $fn$
declare
 sale public.sales%rowtype;
 line public.sale_items%rowtype;
 prior private.checkout_complete_return_proofs%rowtype;
 request jsonb;
 resolved record;
 bottle record;
 key_row record;
 observed uuid[];
 stocks jsonb := '[]';
 result jsonb;
 crate_name text;
 v_published integer;
begin
 if private.business_sale_write_allowed(p_business_id,auth.uid()) is distinct from true
    or private.business_sale_context_matches(p_business_id,p_request_id) is distinct from true then
   raise exception 'This return requires an authorized sale transaction.' using errcode='42501';
 end if;
 select * into strict sale from public.sales
 where (business_id,id,request_id)=(p_business_id,p_sale_id,p_request_id) for update;
 request := sale.request_payload->'completeReturnSet';
 if jsonb_typeof(request) is distinct from 'object' or jsonb_typeof(request->'bottles') is distinct from 'array' then
   raise exception 'Complete return was not sealed with this sale.' using errcode='22023';
 end if;
 if jsonb_array_length(request->'bottles') not between 1 and 120 then
   raise exception 'Check the observed bottle count.' using errcode='22023';
 end if;
 select * into prior from private.checkout_complete_return_proofs where business_id=p_business_id and sale_id=p_sale_id;
 if found then
   if (prior.request_id,prior.saved_request) is distinct from (p_request_id,request) then
     raise exception 'The recorded return is different.' using errcode='22023';
   end if;
   return prior.proof;
 end if;
 -- Published releases and verified links cannot change mid-write.
 lock table private.crate_reference_releases,private.crate_reference_drinks,
   private.crate_reference_types,private.crate_reference_exchanges,
   private.depot_crate_reference_links,private.depot_drink_reference_links in share mode;
 select max(version) into v_published from private.crate_reference_releases where published_at<=statement_timestamp();
 if v_published is null or v_published is distinct from (request->>'version')::int then
   raise exception 'Return rules changed. Review the sale again.' using errcode='22023';
 end if;
 select array_agg(value::uuid order by n) into observed from jsonb_array_elements_text(request->'bottles') with ordinality x(value,n);
 select * into strict line from public.sale_items where business_id=p_business_id and sale_id=p_sale_id
   and product_id=(request->>'owedProductId')::uuid;
 select * into strict resolved from (
   with swap_input as (
     select p_business_id business_id,v_published version,line.product_id owed_product_id,
       (request->>'offeredCatalogueId')::uuid offered_catalogue_id,(request->>'crateTypeId')::uuid received_crate_type_id,
       observed bottles
   ),
   newest as (
  select version from private.crate_reference_releases
  where published_at <= statement_timestamp()
  order by version desc limit 1
), verified as (
  select n.version, p.id as owed_product_id, pc.id as owed_crate_type_id,
         p.bottle_type as owed_bottle_type, wanted_type.pockets as settled_bottles,
         ic.id as received_crate_type_id, offered_type.pockets as received_bottles,
         offered.catalogue_id as offered_catalogue_id, i.bottles
  from swap_input i
  join newest n on n.version=i.version
  join public.products p on p.business_id=i.business_id and p.id=i.owed_product_id
  join private.depot_drink_reference_links d
    on (d.business_id,d.product_id,d.version,d.catalogue_id)=(p.business_id,p.id,n.version,p.catalogue_product_id)
  join private.crate_reference_drinks wanted on (wanted.version,wanted.catalogue_id)=(n.version,d.catalogue_id)
  join private.crate_reference_types wanted_type on (wanted_type.version,wanted_type.code)=(n.version,wanted.crate_code)
  join private.depot_crate_reference_links pl
    on (pl.business_id,pl.version,pl.crate_code,pl.crate_type_id)=(p.business_id,n.version,wanted.crate_code,p.crate_type_id)
  join public.crate_types pc on (pc.business_id,pc.id)=(pl.business_id,pl.crate_type_id)
  join private.crate_reference_drinks offered on (offered.version,offered.catalogue_id)=(n.version,i.offered_catalogue_id)
  join private.crate_reference_types offered_type on (offered_type.version,offered_type.code)=(n.version,offered.crate_code)
  join private.depot_crate_reference_links il
    on (il.business_id,il.version,il.crate_code,il.crate_type_id)=(p.business_id,n.version,offered.crate_code,i.received_crate_type_id)
  join public.crate_types ic on (ic.business_id,ic.id)=(il.business_id,il.crate_type_id)
  where p.is_active and p.bottles_returnable and nullif(btrim(p.bottle_type),'') is not null
    and array_ndims(i.bottles)=1 and cardinality(i.bottles)=offered_type.pockets
    and wanted_type.pockets > 0 and offered_type.pockets > 0
    and pc.pocket_count=wanted_type.pockets and p.bottles_per_crate=wanted_type.pockets
    and ic.pocket_count=offered_type.pockets and offered_type.pockets<>wanted_type.pockets
    and private.crate_reference_full_exchange(n.version, offered.catalogue_id, wanted.catalogue_id, il.crate_code, i.bottles)
)
select version, owed_product_id, owed_crate_type_id, owed_bottle_type,
       1 as settled_crates, settled_bottles,
       received_crate_type_id, 1 as received_crates, received_bottles,
       offered_catalogue_id,
       (select jsonb_object_agg(catalogue_id,quantity)
        from (select id as catalogue_id,count(*) as quantity from unnest(bottles) b(id) group by id) grouped)
        as received_by_catalogue
from verified
 ) verified;
 if line.crates_returned is distinct from 1 or line.bottles_returned is distinct from resolved.settled_bottles
    or line.crates_out is distinct from 1 or line.total_bottles is distinct from resolved.settled_bottles
    or line.crate_type_id is distinct from resolved.owed_crate_type_id then
   raise exception 'Sale line does not match the one completely settled crate.' using errcode='22023';
 end if;
 select name into strict crate_name from public.crate_types
   where business_id=p_business_id and id=resolved.received_crate_type_id for share;
 for bottle in select key::uuid as id,value::integer as quantity from jsonb_each_text(resolved.received_by_catalogue) order by key loop
   select * into strict key_row from private.shared_return_bottle_identity(p_business_id,v_published,bottle.id,resolved.received_crate_type_id);
   if exists(select 1 from jsonb_array_elements(stocks) x where x->>'stockKey'=key_row.stock_key) then
     raise exception 'Two bottle types share the same stock key.' using errcode='22023';
   end if;
   stocks:=stocks||jsonb_build_array(jsonb_build_object('stockKey',key_row.stock_key,'name',key_row.display_name,'quantity',bottle.quantity));
 end loop;
 result:=jsonb_build_object(
   'version',v_published,
   'receivedCrate',jsonb_build_object('id',resolved.received_crate_type_id,'name',crate_name,'quantity',1,'pockets',resolved.received_bottles),
   'receivedBottles',stocks,
   'settled',jsonb_build_object('sealedLine',line.id,'productName',line.product_name,'crates',1,'bottles',resolved.settled_bottles)
 );
 insert into private.checkout_complete_return_proofs values(p_business_id,p_sale_id,p_request_id,request,result);

 -- Reuse the stock tables and sale return journal; they are not parallel ledgers.
 -- Current production return triggers reject an unlisted bottle or capacity
 -- difference. The eventual guard must admit only rows matching this private
 -- proof exactly, in the same sale context. No guard is replaced by this file.
 -- Duplicate keys with ordinary returns fail here, rolling back the sale.
 insert into public.sale_empty_crate_returns(sale_id,crate_type_id,crate_type,quantity,business_id)
 values(p_sale_id,resolved.received_crate_type_id,crate_name,1,p_business_id);
 insert into public.empty_crate_stock(crate_type_id,crate_type,quantity,business_id)
 values(resolved.received_crate_type_id,crate_name,1,p_business_id)
 on conflict(crate_type_id) do update set quantity=public.empty_crate_stock.quantity+1
 where public.empty_crate_stock.business_id=excluded.business_id;
 if not found then raise exception 'Returned crate belongs to a different depot.' using errcode='42501'; end if;
 for bottle in select * from jsonb_to_recordset(stocks) as s("stockKey" text,quantity integer) order by "stockKey" loop
   insert into public.sale_empty_bottle_returns(sale_id,bottle_type,quantity,business_id)
   values(p_sale_id,bottle."stockKey",bottle.quantity,p_business_id);
   insert into public.empty_bottle_stock(bottle_type,quantity,business_id)
   values(bottle."stockKey",bottle.quantity,p_business_id)
   on conflict(business_id,bottle_type) do update set quantity=public.empty_bottle_stock.quantity+excluded.quantity;
 end loop;
 return result;
end;
$fn$;
revoke all on function private.post_single_complete_checkout_return(uuid,uuid,uuid)
from public,anon,authenticated,service_role;

-- Exact proof predicate for the existing sale-return INSERT guards.
-- The existing guards retain their normal checks and default behavior.
create function private.complete_checkout_return_proves(
 p_depot uuid,p_sale uuid,p_kind text,p_resource text,p_quantity integer
) returns boolean
language sql stable security invoker set search_path = ''
as $fn$
select exists(
 select 1 from private.checkout_complete_return_proofs x
 where x.business_id=p_depot and x.sale_id=p_sale
   and private.business_sale_write_allowed(x.business_id,auth.uid())
   and private.business_sale_context_matches(x.business_id,x.request_id)
   and case p_kind
     when 'crate' then x.proof->'receivedCrate'->>'id'=p_resource
       and (x.proof->'receivedCrate'->>'quantity')::int=p_quantity
     when 'bottle' then exists(
       select 1 from jsonb_array_elements(x.proof->'receivedBottles') y
       where y->>'stockKey'=p_resource and (y->>'quantity')::int=p_quantity
     )
     else false
   end
);
$fn$;
revoke all on function private.complete_checkout_return_proves(uuid,uuid,text,text,integer)
from public,anon,authenticated,service_role;
