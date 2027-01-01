-- Disposable signed-browser fixture only.
begin;
alter table public.crate_types disable trigger legacy_scope_business_write;
insert into public.crate_types(id,business_id,name,empty_family,pocket_count,variant,is_legacy)
values('e1322000-0000-4000-9000-000000000110','a7300000-0000-4000-9000-000000000001','Synthetic Radler 20','NB',20,'nb-radler20',false),
('e1322000-0000-4000-9000-000000000113','a7300000-0000-4000-9000-000000000001','Synthetic unrelated NB20','NB',20,'medium-heineken20',false);
alter table public.crate_types enable trigger legacy_scope_business_write;
insert into private.depot_crate_reference_links(business_id,crate_type_id,version,crate_code)
values('a7300000-0000-4000-9000-000000000001','e1322000-0000-4000-9000-000000000110',1,'nb-radler20');
-- An existing distinct drink on the same crate must not be rewritten.
alter table public.products disable trigger legacy_scope_business_write;
alter table public.stock disable trigger legacy_scope_business_write;
insert into public.products(id,business_id,name,bottles_per_crate,full_crate_price,bottle_price,bottles_returnable,bottle_type,crate_type_id,empty_family,catalogue_product_id)
values('e1322000-0000-4000-9000-000000000114','a7300000-0000-4000-9000-000000000001','Synthetic Desperados',20,1000,50,true,'Desperados','e1322000-0000-4000-9000-000000000110','NB',(select id from public.product_catalogue where name='Desperados'));
insert into public.stock(product_id,total_bottles,business_id)
values('e1322000-0000-4000-9000-000000000114',7,'a7300000-0000-4000-9000-000000000001');
insert into public.products(id,business_id,name,bottles_per_crate,full_crate_price,bottle_price,bottles_returnable,bottle_type,crate_type_id,empty_family,catalogue_product_id)
values('e1322000-0000-4000-9000-000000000115','a7300000-0000-4000-9000-000000000001','Synthetic Radler',20,1000,50,true,'Radler','e1322000-0000-4000-9000-000000000110','NB','d750a597-8323-4af7-b9dc-7067bdd8c346');
insert into public.stock(product_id,total_bottles,business_id)
values('e1322000-0000-4000-9000-000000000115',11,'a7300000-0000-4000-9000-000000000001');
alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
insert into public.empty_crate_stock(crate_type_id,business_id,crate_type,quantity)
values('e1322000-0000-4000-9000-000000000110','a7300000-0000-4000-9000-000000000001','Synthetic Radler 20',2);
alter table public.empty_crate_stock enable trigger legacy_scope_business_write;
alter table public.products enable trigger legacy_scope_business_write;
alter table public.stock enable trigger legacy_scope_business_write;
commit;
