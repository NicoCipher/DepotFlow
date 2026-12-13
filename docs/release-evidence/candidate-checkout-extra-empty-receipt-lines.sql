-- #130 candidate only. Private supplemental receipt lines, with the sale
-- as their single foreign-key source for customer, request and business date.
begin;
create table private.checkout_extra_empty_receipt_lines (
  business_id uuid not null,
  sale_id uuid not null,
  actor_id uuid not null,
  kind text not null check (kind in ('crate','bottle')),
  physical_type text not null check (length(physical_type) between 1 and 128 and
    physical_type=btrim(physical_type) and physical_type !~ '[[:cntrl:]]'),
  disposition text not null check (disposition in ('hold','unallocated','older_debt')),
  quantity integer not null check (quantity>0),
  previous_owed integer,
  remaining_before_sale integer,
  primary key(business_id,sale_id,kind,physical_type,disposition),
  foreign key(business_id,sale_id) references public.sales(business_id,id),
  check (kind<>'crate' or physical_type ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  check ((disposition='older_debt' and previous_owed is not null and remaining_before_sale is not null
      and previous_owed>=quantity and remaining_before_sale=previous_owed-quantity)
    or (disposition in ('hold','unallocated') and previous_owed is null and remaining_before_sale is null))
);
alter table private.checkout_extra_empty_receipt_lines enable row level security;
revoke all on private.checkout_extra_empty_receipt_lines from public,anon,authenticated,service_role;

create function private.reject_checkout_extra_empty_receipt_edit()
returns trigger language plpgsql set search_path='' as $guard$
begin
  raise exception 'Saved empty-return receipt lines are immutable' using errcode='23514';
end;
$guard$;
revoke all on function private.reject_checkout_extra_empty_receipt_edit()
from public,anon,authenticated,service_role;
create trigger reject_checkout_extra_empty_receipt_edit
before update or delete on private.checkout_extra_empty_receipt_lines for each row
execute function private.reject_checkout_extra_empty_receipt_edit();

-- No insert or read RPC exists for these lines yet. The eventual writer
-- must bind them to its newly saved exact sale in the same transaction,
-- after validating physical types and credit locks on that request.
commit;
