-- Disposable release candidate. Review only; never creates a sale or moves stock.
begin;
create function private.review_scoped_packing(p_business uuid,p_customer uuid,p_selection jsonb)
returns jsonb language plpgsql volatile set search_path='' as $review$
declare
 v_requires_deposit boolean;
 v_selection jsonb;
 v_options jsonb;
 v_terms jsonb;
 v_quote jsonb;
begin
 perform private.lock_packing_checkout_scope(p_business);
 select c.empties_deposit_required into v_requires_deposit from public.customers c
 where c.business_id=p_business and c.id=p_customer and c.archived_at is null for share;
 if not found then raise exception 'Choose an active customer for carry crates' using errcode='42501'; end if;
 v_selection:=private.canonical_packing_selection(p_selection);
 v_options:=private.packing_checkout_options(p_business);
 if exists (select from jsonb_array_elements(v_selection) s
   where not exists(select from jsonb_array_elements(v_options) o
    where o->>'id'=s->>'crateTypeId' and (o->>'available')::integer >= (s->>'quantity')::integer))
 then raise exception 'Not enough verified carry crates. Review the sale again.' using errcode='40001'; end if;
 if v_requires_deposit is false then
  return jsonb_build_object('customerId',p_customer,'state','no_deposit','termsRevision',null,'amount',0,'crates',v_selection);
 end if;
 v_terms:=private.owner_depot_deposit_terms(p_business);
 v_quote:=private.resolve_packing_deposit_quote(p_business,(v_terms->>'revision')::bigint,v_selection);
 return v_quote || jsonb_build_object('customerId',p_customer,'state','deposit_due');
end
$review$;
revoke all on function private.review_scoped_packing(uuid,uuid,jsonb)
 from public,anon,authenticated,service_role;
commit;
