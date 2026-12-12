-- Disposable DB only. Simulate the already verified Radler-linked physical
-- crate. Tiger must reuse it and must not create or rename any crate row.
begin;
alter table public.crate_types disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy)
values('e2258000-0000-4000-9000-000000000393','a7300000-0000-4000-9000-000000000001','Star Radler crate','NB',20,'nb-radler20',false);
alter table public.crate_types enable trigger legacy_scope_business_write;
insert into private.depot_crate_reference_links(business_id,crate_type_id,version,crate_code)
select 'a7300000-0000-4000-9000-000000000001','e2258000-0000-4000-9000-000000000393',max(version),'nb-radler20'
from private.crate_reference_releases;
commit;
