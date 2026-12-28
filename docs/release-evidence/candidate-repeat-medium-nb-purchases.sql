-- Disposable rehearsal: use the existing purchase and pooled-returns ledger for verified Medium Heineken only.
begin;
do $repeat$
declare
 f constant regprocedure := 'private.receive_with_other_full_empties(uuid,uuid,uuid,uuid,integer,integer,uuid,integer,integer,integer,date,uuid)'::regprocedure;
 s text := pg_get_functiondef(f);
 prior constant text := $a$      and (p.is_active or (p.purchase_only and p_count>0 and p_alternate_count=0 and exists(
        select 1 from private.first_medium_nb_pool_context x
        where x.tx=txid_current() and x.actor_id=auth.uid() and x.business_id=p_business_id
          and x.request_id=p_request_id and x.product_id=p_product_id and x.quantity=p_count
      ))) and p.bottles_returnable$a$;
 updated constant text := $b$      and (p.is_active or (p.purchase_only and not p.is_active and p_count>0 and p_alternate_count=0
        and p.catalogue_product_id='8c0fed6f-0241-4f32-b8fa-a35b16da2e69'
        and p.bottles_per_crate=20 and c.pocket_count=20 and c.empty_family='NB'
        and not c.is_legacy and c.variant='medium-heineken20'
      )) and p.bottles_returnable$b$;
begin
 if md5(s)<>'870fc17e408a7cc0b0d456890b7a8bf3' or
    (length(s)-length(replace(s,prior,'')))/length(prior)<>1 then
   raise exception 'Hosted Medium Heineken pool baseline changed; no patch applied.';
 end if;
 execute replace(s,prior,updated);
end;
$repeat$;
commit;
