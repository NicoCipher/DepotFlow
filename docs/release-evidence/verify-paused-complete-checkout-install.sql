-- Candidate hosted post-install probe. Reads metadata and gates, not customer records.
-- Run only AFTER the proposed schema package while checkout is still paused.
-- Do not use this check as authorization to choose a depot or open sales.
begin isolation level repeatable read read only;
do $check$
declare
 option_reader regprocedure:=to_regprocedure('public.owner_checkout_complete_return_options(uuid,uuid[])');
 stock_writer regprocedure:=to_regprocedure('private.post_single_complete_checkout_return(uuid,uuid,uuid)');
 recovery regprocedure:=to_regprocedure('public.check_business_deposit_sale_request(uuid,uuid,boolean)');
begin
 if not exists(select 1 from private.business_sales_gate where singleton and not enabled)
 or not exists(select 1 from private.business_customer_payment_gate where singleton and not enabled) then
   raise exception 'Broad sales and customer payment gates must be off.';
 end if;
 if not exists(select 1 from private.full_checkout_pilot where singleton and business_id is null and not enabled)
 then raise exception 'A pilot is selected or enabled; this is not an initial paused rehearsal.'; end if;
 if option_reader is null or stock_writer is null or recovery is null
 then raise exception 'The complete checkout rules, writer or recovery function is not installed.'; end if;
 if exists(select 1 from private.checkout_complete_return_proofs)
 then raise exception 'A completed swap exists before activation.'; end if;
 if has_function_privilege('anon',option_reader,'EXECUTE')
 or not has_function_privilege('authenticated',option_reader,'EXECUTE')
 or has_function_privilege('anon',stock_writer,'EXECUTE')
 or has_function_privilege('authenticated',stock_writer,'EXECUTE')
 or has_table_privilege('anon','private.checkout_complete_return_proofs','SELECT')
 or has_table_privilege('authenticated','private.checkout_complete_return_proofs','SELECT')
 then raise exception 'Checkout read or write grants do not match the paused contract.'; end if;
end $check$;
rollback;
