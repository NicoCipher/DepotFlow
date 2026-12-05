-- Count-only crate options for new and previously saved opening returns.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create or replace function private.opening_return_options(p_version integer)
returns table(key text, brewery text, kind text, label text)
language sql stable set search_path=''
as $options$
 with crates as (
  select c.code,case c.brewery when 'International Breweries' then 'IB' when 'Guinness' then 'GN' else c.brewery end brewery,
   c.label,coalesce(c.pockets,(
    select min(p.units) from private.crate_reference_drinks d
    join private.depot_opening_count_packs p on p.catalogue_id=d.catalogue_id and p.kind='crate'
    where d.version=c.version and d.crate_code=c.code
    having count(distinct p.units)=1
   )) pockets
  from private.crate_reference_types c where c.version=p_version
 ), mapped as (
  select c.*,d.catalogue_id,p.name
  from private.crate_reference_drinks d
  join crates c on c.code=d.crate_code
  join public.product_catalogue p on p.id=d.catalogue_id
  where d.version=p_version
 ), loose as (
  select m.catalogue_id,m.brewery,m.name from mapped m
  union all
  select p.id,coalesce(p.manufacturer,'IB'),p.name
  from private.depot_opening_count_packs k join public.product_catalogue p on p.id=k.catalogue_id
  where k.kind='crate' and (p.manufacturer in ('NB','GN') or (p.manufacturer is null and p.name='Budweiser'))
    and not exists(select 1 from mapped m where m.catalogue_id=p.id)
 )
 select 'crate:'||c.code,c.brewery,'crate',c.label||' · '||c.pockets||' pockets' from crates c where c.pockets is not null
 union all
 select 'bottle:'||l.catalogue_id,l.brewery,'bottle',case l.name when 'Radler' then 'Star Radler' else l.name end from loose l
 union all
 -- One observed complete-crate total per brewery. It says nothing about
 -- pack sizes, individual bottle identity, or operational exchange eligibility.
 select 'complete:'||lower(b.code),b.code,'complete',b.label
 from (values ('NB','Nigerian Breweries'),('IB','International Breweries'),('GN','Guinness')) b(code,label)
 union all
 -- Owner-confirmed physical crate options, not bottle-fit or exchange mappings.
 select v.key,'NB','crate',v.label
 from (values
  ('crate:nb-medium-heineken20','Medium Heineken crate · 20 pockets'),
  ('crate:nb-small-legend24','Small Legend crate · 24 pockets'),
  ('crate:nb-general24','NBL crate · 24 pockets'),
  ('crate:nb-amstel24','Amstel crate · 24 pockets')
 ) v(key,label)
 where exists (select 1 from private.crate_reference_releases r where r.version=p_version)
$options$;
revoke all on function private.opening_return_options(integer) from public,anon,authenticated,service_role;

commit;
