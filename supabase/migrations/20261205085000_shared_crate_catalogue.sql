-- A new reference release changes future setup only. No tenant stock or sales writes.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table private.crate_reference_releases (
  version integer primary key check (version>0),
  published_at timestamptz not null default now()
);
create table private.crate_reference_types (
  version integer not null references private.crate_reference_releases(version),
  code text not null, brewery text not null, label text not null,
  pockets integer check (pockets between 1 and 120),
  marking_notes text, photo_path text,
  primary key (version,code)
);
create table private.crate_reference_drinks (
  version integer not null,
  catalogue_id uuid not null references public.product_catalogue(id),
  crate_code text not null,
  -- Mixing group is not a bottle identity; store the actual bottle received.
  bottle_group text not null, exchange_group text not null,
  -- Only an independently corroborated, ready-to-use mapping can create a depot crate.
  setup_ready boolean not null default false,
  bottle_size text,
  primary key(version,catalogue_id),
  foreign key(version,crate_code) references private.crate_reference_types(version,code)
);
create table private.crate_reference_exchanges (
  version integer not null references private.crate_reference_releases(version),
  brought_set text not null, wanted_set text not null,
  primary key (version,brought_set,wanted_set)
);
create table private.depot_crate_reference_links (
  business_id uuid not null references private.businesses(id),
  crate_type_id uuid not null,
  version integer not null,
  crate_code text not null,
  primary key (business_id,version,crate_code),
  unique (business_id,crate_type_id),
  foreign key (business_id,crate_type_id) references public.crate_types(business_id,id),
  foreign key (version,crate_code) references private.crate_reference_types(version,code)
);

create table private.depot_drink_reference_links (
  business_id uuid not null,
  product_id uuid not null,
  version integer not null,
  catalogue_id uuid not null,
  primary key (business_id,product_id),
  foreign key (business_id,product_id) references public.products(business_id,id),
  foreign key (version,catalogue_id) references private.crate_reference_drinks(version,catalogue_id)
);

do $acl$
declare t text;
begin
  foreach t in array array['crate_reference_releases','crate_reference_types',
    'crate_reference_drinks','crate_reference_exchanges','depot_crate_reference_links','depot_drink_reference_links'] loop
    execute format('alter table private.%I enable row level security',t);
    execute format('revoke all on private.%I from public,anon,authenticated,service_role',t);
  end loop;
end;
$acl$;

insert into private.crate_reference_releases(version) values(1);
insert into private.crate_reference_types(version,code,brewery,label,pockets,marking_notes) values
 (1,'nb12','NB','Regular NB crate',12,null),
 (1,'nb-radler20','NB','Star Radler crate',20,null),
 (1,'nb-gulder','NB','Gulder crate',null,'Shorter crate; the shorter, wider Gulder bottles do not fit the regular NB crate.'),
 (1,'ib-trophy12','International Breweries','Trophy crate',12,null),
 (1,'ib-flying-fish20','International Breweries','Flying Fish crate',20,null),
 (1,'gn12','Guinness','Guinness crate',12,null),
 (1,'gn24','Guinness','Guinness crate',24,null);

-- Bind exact existing catalogue names AND expected manufacturer only. No fuzzy
-- match, inferred sibling pack, or catalogue insertion. Fail release on drift.
do $seed$
declare n integer;
begin
 insert into private.crate_reference_drinks
 (version,catalogue_id,crate_code,bottle_group,exchange_group,setup_ready,bottle_size)
 select 1,p.id,v.crate_code,v.bottle_group,v.exchange_group,v.ready,v.bottle_size
 from (values
  ('Goldberg','NB','nb12','nb-standard','nb-standard',true,'60 cl'),
  ('33','NB','nb12','nb-standard','nb-standard',false,null),
  ('Life','NB','nb12','nb-standard','nb-standard',false,null),
  ('Star','NB','nb12','nb-star','nb-star',false,null),
  ('Radler','NB','nb-radler20','nb-radler','nb-radler',false,null),
  ('Gulder','NB','nb-gulder','nb-gulder','nb-gulder',false,null),
  ('Trophy',null,'ib-trophy12','ib-trophy','ib-trophy',false,null),
  ('Castle Lite',null,'ib-trophy12','ib-trophy','ib-trophy',false,null),
  ('Trophy Stout',null,'ib-trophy12','ib-trophy','ib-trophy',false,null),
  ('Flying Fish',null,'ib-flying-fish20','ib-flying-fish','ib-flying-fish',false,null),
  ('Big Stout','GN','gn12','gn-big-stout','gn-big-stout',false,null),
  ('Origin','GN','gn12','gn-big-orijin','gn-big-orijin',false,null),
  ('Big Ice','GN','gn12','gn-big-ice','gn-big-ice',false,null),
  ('Malta','GN','gn24','gn-small','gn24',false,null),
  ('Small Stout','GN','gn24','gn-small','gn24',false,null),
  ('Small Ice','GN','gn24','gn-small','gn24',false,null)
 ) v(name,manufacturer,crate_code,bottle_group,exchange_group,ready,bottle_size)
 join public.product_catalogue p on p.name=v.name and p.manufacturer is not distinct from v.manufacturer;
 get diagnostics n=row_count;
 if n<>16 then raise exception 'Expected all 16 exact crate reference drink identities, got %',n; end if;
end;
$seed$;
insert into private.crate_reference_exchanges values
 (1,'nb-standard','nb-standard'),(1,'nb-star','nb-star'),(1,'nb-radler','nb-radler'),
 (1,'nb-gulder','nb-gulder'),(1,'nb-radler','nb-standard'),(1,'nb-standard','nb-radler'),
 (1,'nb-standard','nb-gulder'),
 (1,'ib-trophy','ib-trophy'),(1,'ib-flying-fish','ib-flying-fish'),
 (1,'ib-trophy','ib-flying-fish'),(1,'ib-flying-fish','ib-trophy'),
 (1,'gn24','gn24'),
 (1,'gn-big-stout','gn-big-stout'),(1,'gn-big-orijin','gn-big-orijin'),(1,'gn-big-ice','gn-big-ice'),
 (1,'gn-big-stout','gn24'),(1,'gn24','gn-big-stout'),
 (1,'gn-big-orijin','gn24'),(1,'gn24','gn-big-orijin'),
 (1,'gn-big-ice','gn24'),(1,'gn24','gn-big-ice');

create function public.read_depot_crate_reference(p_business_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $ref$
declare v integer;
begin
 if not private.owns_new_business(p_business_id) then
   raise exception 'Depot not available' using errcode='42501';
 end if;
 select max(version) into v from private.crate_reference_releases;
 return jsonb_build_object('version',v,'hasPriorPackaging',(
   exists(select 1 from public.crate_types where business_id=p_business_id and not is_legacy)
   and not exists(select 1 from private.depot_crate_reference_links where business_id=p_business_id)
 ),'drinks',(
   select coalesce(jsonb_agg(jsonb_build_object(
     'catalogueId',d.catalogue_id,'crateCode',c.code,'brewery',c.brewery,
     'label',c.label,'pockets',c.pockets,'markingNotes',c.marking_notes,
     'photoPath',c.photo_path,'setupReady',d.setup_ready,'bottleSize',d.bottle_size,
     'bottleGroup',d.bottle_group,'exchangeGroup',d.exchange_group
   ) order by d.catalogue_id),'[]'::jsonb)
   from private.crate_reference_drinks d join private.crate_reference_types c
     on (c.version,c.code)=(d.version,d.crate_code) where d.version=v
 ),'fullExchanges',(
   select coalesce(jsonb_agg(jsonb_build_object('brought',e.brought_set,'wanted',e.wanted_set)
     order by e.brought_set,e.wanted_set),'[]'::jsonb)
   from private.crate_reference_exchanges e where e.version=v
 ));
end;
$ref$;
revoke all on function public.read_depot_crate_reference(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_depot_crate_reference(uuid) to authenticated;

-- Internal classifier: describes complete-set exchange eligibility only.
-- It never credits, moves, charges for, or rewrites a crate or bottle.
create function private.crate_reference_full_exchange(
 p_version integer,p_offered uuid,p_wanted uuid,p_crate_code text,p_bottles uuid[]
) returns boolean language sql stable set search_path=''
as $exchange$
 select exists(
   select 1 from private.crate_reference_drinks x
   join private.crate_reference_types c on (c.version,c.code)=(x.version,x.crate_code)
   join private.crate_reference_drinks y on y.version=x.version and y.catalogue_id=p_wanted
   join private.crate_reference_exchanges e on (e.version,e.brought_set,e.wanted_set)
      =(x.version,x.exchange_group,y.exchange_group)
   where x.version=p_version and x.catalogue_id=p_offered and x.crate_code=p_crate_code
     and c.pockets=cardinality(p_bottles)
     and not exists(
       select 1 from unnest(p_bottles) b(id)
       where not exists(select 1 from private.crate_reference_drinks z
          where z.version=x.version and z.catalogue_id=b.id
            and z.crate_code=x.crate_code and z.bottle_group=x.bottle_group)
     )
 );
$exchange$;
revoke all on function private.crate_reference_full_exchange(integer,uuid,uuid,text,uuid[])
from public,anon,authenticated,service_role;

-- No caller-supplied crate, pockets, bottle type, tenant linkage or stock.
-- The existing assortment writers retain their checks and release gates.
create function public.add_depot_reference_drink(
 p_business_id uuid,p_request_id uuid,p_catalogue_id uuid,p_reference_version integer,
 p_full_price integer,p_bottle_price integer
) returns uuid language plpgsql volatile security definer set search_path=''
as $setup$
declare
 v_crate uuid; v_map record; v_result uuid;
begin
 perform 1 from private.business_memberships m join private.businesses b on b.id=m.business_id
 where b.id=p_business_id and b.status='setup' and b.legacy_singleton is null
   and m.user_id=auth.uid() and m.status='active' and m.member_kind='owner' for share of m,b;
 if not found then raise exception 'Depot not available' using errcode='42501'; end if;
 perform 1 from private.business_assortment_setup_gate where enabled for share;
 if not found or not exists(select 1 from private.legacy_write_scope_gate where enabled) then
   raise exception 'Drink setup is not available' using errcode='42501';
 end if;
 select c.code,c.brewery,c.label,c.pockets,d.bottle_size,d.version,p.name
 into v_map from private.crate_reference_drinks d
 join private.crate_reference_types c on (c.version,c.code)=(d.version,d.crate_code)
 join public.product_catalogue p on p.id=d.catalogue_id
 where d.catalogue_id=p_catalogue_id and d.version=p_reference_version
   and d.version=(select max(version) from private.crate_reference_releases)
   and d.setup_ready and c.pockets is not null;
 if not found then raise exception 'Current packaging is not verified for this drink' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('depotflow-assortment:'||p_business_id::text,0));
 -- A new version must not silently create a new physical identity.
 select l.crate_type_id into v_crate from private.depot_crate_reference_links l
 join private.crate_reference_types c on (c.version,c.code)=(l.version,l.crate_code)
 join public.crate_types ct on (ct.business_id,ct.id)=(l.business_id,l.crate_type_id)
 where l.business_id=p_business_id and l.crate_code=v_map.code
   and not ct.is_legacy and ct.pocket_count=v_map.pockets and ct.empty_family=v_map.brewery
   and c.pockets=v_map.pockets and c.brewery=v_map.brewery order by l.version desc limit 1;
 if v_crate is null then
   if exists(select 1 from private.depot_crate_reference_links
      where business_id=p_business_id and crate_code=v_map.code)
      or exists(select 1 from public.crate_types c
      where c.business_id=p_business_id and not c.is_legacy
        and c.pocket_count=v_map.pockets
        and not exists(select 1 from private.depot_crate_reference_links l
            where l.business_id=p_business_id and l.crate_type_id=c.id)) then
     raise exception 'Existing physical crate needs reconciliation before setup' using errcode='22023';
   end if;
   v_crate:=public.create_business_crate_type(p_business_id,gen_random_uuid(),
     v_map.label,v_map.brewery,v_map.pockets,v_map.code);
   insert into private.depot_crate_reference_links values(p_business_id,v_crate,v_map.version,v_map.code);
 end if;
 v_result:=public.add_business_catalogue_drink(p_business_id,p_request_id,p_catalogue_id,
   v_crate,v_map.pockets,p_full_price,null,null,p_bottle_price,true,v_map.name,v_map.bottle_size);
 insert into private.depot_drink_reference_links values(p_business_id,v_result,v_map.version,p_catalogue_id)
   on conflict (business_id,product_id) do nothing;
 return v_result;
end;
$setup$;
revoke all on function public.add_depot_reference_drink(uuid,uuid,uuid,integer,integer,integer)
from public,anon,authenticated,service_role;
grant execute on function public.add_depot_reference_drink(uuid,uuid,uuid,integer,integer,integer)
to authenticated;
commit;
