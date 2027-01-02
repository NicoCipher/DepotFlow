-- Dormant candidate only; no public endpoint or new execute grants.
alter table private.customer_deposit_return_visits alter column product_id drop not null,
 add column component_key text,
 add constraint deposit_visit_exact_component check(
  (product_id is not null and component_key is null)
  or (product_id is null and component_key is not null and
     component_key ~ '^carry:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:bare-crate$'));

create function private.record_customer_carrier_deposit_return(
 p_business_id uuid,p_customer_id uuid,p_sale_id uuid,p_component_key text,p_request_id uuid,p_parts jsonb
) returns jsonb language plpgsql volatile security definer set search_path='' as $visit$
declare actor uuid:=auth.uid(); prior private.customer_deposit_return_visits%rowtype;
 charge private.sale_deposit_liabilities%rowtype; part jsonb; item jsonb; n integer;
 crates integer; expected_crates bigint; returned bigint; remaining bigint; refund integer; result jsonb;
begin
 if p_business_id is null or p_customer_id is null or p_sale_id is null or p_request_id is null
   or not coalesce(p_component_key ~ '^carry:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:bare-crate$',false)
   or jsonb_typeof(p_parts) is distinct from 'array' then raise exception 'Invalid return' using errcode='22023'; end if;
 if jsonb_array_length(p_parts)<>1 then raise exception 'Review the exact carrier' using errcode='22023'; end if;
 part:=p_parts->0;
 if jsonb_typeof(part) is distinct from 'object'
  or not (part ?& array['kind','crates','bottles','expectedCrates','expectedBottles'])
  or part-array['kind','crates','bottles','expectedCrates','expectedBottles']<>'{}'::jsonb
  or part->>'kind' is distinct from 'bare-crate'
  or not coalesce(part->>'crates' ~ '^[1-9][0-9]{0,8}$' and part->>'expectedCrates' ~ '^[0-9]{1,12}$',false)
  or part->>'bottles' is distinct from '0' or part->>'expectedBottles' is distinct from '0'
 then raise exception 'Invalid carrier return counts' using errcode='22023'; end if;
 crates:=(part->>'crates')::integer; expected_crates:=(part->>'expectedCrates')::bigint;
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
  where b.id=p_business_id and b.legacy_singleton is null and b.status='active'
   and m.user_id=actor and m.status='active' and m.member_kind='owner' for share of m,b;
 if not found then raise exception 'Return unavailable' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-return-visit:'||p_business_id||':'||p_request_id,0));
 select * into prior from private.customer_deposit_return_visits where business_id=p_business_id and request_id=p_request_id;
 if found then
  if (prior.actor_id,prior.customer_id,prior.sale_id,prior.product_id,prior.component_key,prior.reviewed_parts)
   is distinct from (actor,p_customer_id,p_sale_id,null::uuid,p_component_key,p_parts)
  then raise exception 'Return does not match the saved request' using errcode='40001'; end if;
  return prior.result;
 end if;
 select * into charge from private.sale_deposit_liabilities where business_id=p_business_id and sale_id=p_sale_id for update;
 if not found then raise exception 'Return unavailable' using errcode='42501'; end if;
 perform 1 from public.sales where business_id=p_business_id and id=p_sale_id and customer_id=p_customer_id for share;
 if not found then raise exception 'Return unavailable' using errcode='42501'; end if;
 select count(*),jsonb_agg(x)->0 into n,item from jsonb_array_elements(charge.components) x
  where x->>'origin'='carry-crate' and x->>'componentKey'=p_component_key
   and x->>'crateTypeId'=split_part(p_component_key,':',2) and x->>'kind'='bare-crate' and x->>'productId' is null;
 if n<>1 then raise exception 'Return unavailable' using errcode='42501'; end if;
 select coalesce(sum(i.crates),0) into returned from private.deposit_return_intakes i
  where i.business_id=p_business_id and i.sale_id=p_sale_id and i.product_id is null
   and i.component_key=p_component_key and i.kind='bare-crate';
 remaining:=(item->>'quantity')::integer-returned;
 if remaining is distinct from expected_crates then raise exception 'The return changed. Check updated counts.' using errcode='40001'; end if;
 if crates>remaining then raise exception 'Too many pieces' using errcode='22023'; end if;
 refund:=private.accept_exact_deposit_component_return(p_business_id,p_sale_id,gen_random_uuid(),p_component_key,
  crates,(item->>'crateTypeId')::uuid,crates,null,0);
 result:=jsonb_build_object('cratesStillOwed',remaining-crates,'bottlesStillOwed',0,'refundDue',refund);
 insert into private.customer_deposit_return_visits(business_id,request_id,actor_id,customer_id,sale_id,product_id,component_key,reviewed_parts,result)
 values(p_business_id,p_request_id,actor,p_customer_id,p_sale_id,null,p_component_key,p_parts,result);
 return result;
end $visit$;
revoke all on function private.record_customer_carrier_deposit_return(uuid,uuid,uuid,text,uuid,jsonb)
 from public,anon,authenticated,service_role;
