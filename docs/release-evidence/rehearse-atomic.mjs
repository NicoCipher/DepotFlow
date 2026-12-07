import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const db = new PGlite();
const ids = Object.fromEntries(['depot','other','radler','gold','crate','regular','product','second'].map((k,i) => [k,'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0')]));
const {depot,other,radler,gold,crate,regular,product,second}=ids;
await db.exec(`
create role anon;
create role authenticated;
create role service_role;
create schema private;
create table private.crate_reference_releases(version int primary key, published_at timestamptz);
create table private.crate_reference_drinks(version int,catalogue_id uuid,crate_code text,bottle_group text);
create table private.crate_reference_types(version int,code text,pockets int);
create table private.depot_crate_reference_links(business_id uuid,crate_type_id uuid,version int,crate_code text);
create table private.depot_drink_reference_links(business_id uuid,product_id uuid,version int,catalogue_id uuid);
create table public.product_catalogue(id uuid,name text);
create table public.crate_types(business_id uuid,id uuid,pocket_count int);
create table public.products(business_id uuid,id uuid,bottles_returnable bool,catalogue_product_id uuid,bottle_type text,is_active bool);
create table public.empty_bottle_stock(business_id uuid,bottle_type text,quantity int);
insert into private.crate_reference_releases values(1,now()),(2,now()+interval '1 day');
insert into private.crate_reference_drinks values(1,'${radler}','radler20','nb-radler'),(1,'${gold}','nb12','nb-standard');
insert into private.crate_reference_types values(1,'radler20',20),(1,'nb12',12);
insert into private.depot_crate_reference_links values('${depot}','${crate}',1,'radler20'),('${depot}','${regular}',1,'nb12');
insert into public.product_catalogue values('${radler}','Star Radler'),('${gold}','Goldberg');
insert into public.crate_types values('${depot}','${crate}',20),('${depot}','${regular}',12);
insert into public.products values('${depot}','${product}',true,'${gold}','Goldberg',true);
insert into private.depot_drink_reference_links values('${depot}','${product}',1,'${gold}');
`);
await db.exec(await readFile(new URL('./shared-return-bottle-identity.sql', import.meta.url),'utf8'));
const sale='00000000-0000-4000-8000-000000000010';
const request='00000000-0000-4000-8000-000000000011';
await db.exec(`
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select '${depot}'::uuid $$;
create function private.business_sale_write_allowed(uuid,uuid) returns bool language sql stable
 as $$ select $1='${depot}' and $2=auth.uid() $$;
create function private.business_sale_context_matches(uuid,uuid) returns bool language sql stable
 as $$ select $1='${depot}' and $2::text=current_setting('fixture.request',true) $$;
create table private.crate_reference_exchanges(version int,brought_set text,wanted_set text);
alter table private.crate_reference_drinks add column exchange_group text;
update private.crate_reference_drinks set exchange_group=bottle_group;
insert into private.crate_reference_exchanges values (1,'nb-radler','nb-standard');
create function private.crate_reference_full_exchange(int,uuid,uuid,text,uuid[]) returns boolean language sql stable as $$
 select exists(
   select 1 from private.crate_reference_drinks a
   join private.crate_reference_types c on (c.version,c.code)=(a.version,a.crate_code)
   join private.crate_reference_drinks b on b.version=a.version and b.catalogue_id=$3
   join private.crate_reference_exchanges e on (e.version,e.brought_set,e.wanted_set)=(a.version,a.exchange_group,b.exchange_group)
   where (a.version,a.catalogue_id,a.crate_code)=($1,$2,$4)
     and c.pockets=cardinality($5)
     and not exists(select 1 from unnest($5) x
       where not exists(select 1 from private.crate_reference_drinks z where (z.version,z.catalogue_id,z.crate_code,z.bottle_group)=(a.version,x,a.crate_code,a.bottle_group)))
 );
$$;
alter table public.crate_types add column name text;
update public.crate_types set name=case when pocket_count=20 then 'Star Radler crate' else 'Regular NB crate' end;
alter table public.products add column crate_type_id uuid, add column bottles_per_crate int;
update public.products set crate_type_id='${regular}',bottles_per_crate=12;
alter table public.empty_bottle_stock add unique(business_id,bottle_type);
create table public.sales(business_id uuid,id uuid,request_id uuid,request_payload jsonb,primary key(business_id,id));
create table public.sale_items(business_id uuid,sale_id uuid,id uuid,product_id uuid,product_name text,
  crates_returned int,bottles_returned int,crates_out int,total_bottles int,crate_type_id uuid);
create table public.sale_empty_crate_returns(sale_id uuid,crate_type_id uuid,crate_type text,quantity int,business_id uuid,primary key(sale_id,crate_type_id));
create table public.sale_empty_bottle_returns(sale_id uuid,bottle_type text,quantity int,business_id uuid,primary key(sale_id,bottle_type));
create table public.empty_crate_stock(crate_type_id uuid primary key,crate_type text,quantity int,business_id uuid);
create table fixture_balance(customer uuid primary key,crates int,bottles int);
insert into fixture_balance values ('${other}',3,36);
insert into public.empty_crate_stock values('${crate}','Star Radler crate',7,'${depot}');
insert into public.empty_bottle_stock values('${depot}','catalogue-bottle:${radler}',3);
`);
await db.exec(await readFile(new URL('./complete-return-atomic-candidate.sql', import.meta.url),'utf8'));
// Only the additional proof branch is rehearsed here. The existing production
// guard and the original browser checkout are not wired by this artifact.
await db.exec(`
create function fixture_proof_gate() returns trigger language plpgsql as $$
declare key text;
begin
 key:=case tg_argv[0] when 'crate' then to_jsonb(new)->>'crate_type_id' else to_jsonb(new)->>'bottle_type' end;
 if not private.complete_checkout_return_proves(new.business_id,new.sale_id,tg_argv[0],key,new.quantity)
  then raise exception 'Unproved return'; end if;
 return new;
end $$;
create trigger fixture_proof_crate before insert on public.sale_empty_crate_returns
  for each row execute function fixture_proof_gate('crate');
create trigger fixture_proof_bottle before insert on public.sale_empty_bottle_returns
  for each row execute function fixture_proof_gate('bottle');
`);
const post=async(d=depot,r=request)=>(await db.query('select private.post_single_complete_checkout_return($1,$2,$3) p',[d,sale,r])).rows[0].p;
async function open(bottles=Array(20).fill(radler),settle=12,rev=1){
 await db.query("select set_config('fixture.request',$1,true)",[request]);
 await db.query('insert into public.sales values($1,$2,$3,$4)',[depot,sale,request,
  {completeReturnSet:{version:rev,owedProductId:product,offeredCatalogueId:radler,crateTypeId:crate,bottles}}]);
 await db.query("insert into public.sale_items values($1,$2,$3,$4,'Goldberg',1,$5,1,12,$6)",[depot,sale,second,product,settle,regular]);
 // Existing balances stay unchanged: the sale item records the current settlement.
}
const count=async table=>(await db.query('select count(*)::int c from '+table)).rows[0].c;
const stock=async()=>[
 (await db.query('select quantity from public.empty_crate_stock where crate_type_id=$1',[crate])).rows[0].quantity,
 (await db.query('select quantity from public.empty_bottle_stock where business_id=$1 and bottle_type=$2',[depot,'catalogue-bottle:'+radler])).rows[0].quantity
];
const transaction=async(name,test)=>{
 await db.exec('begin'); try{ await test(); console.log('PASS:',name); } finally{await db.exec('rollback');}
};
await transaction('posts 1 crate and 20 bottles while the sale settles 1 and 12, idempotently',async()=>{
 await open(); const proof=await post();
 assert.equal(proof.settled.bottles,12); assert.equal(proof.receivedBottles[0].quantity,20);
 assert.deepEqual(await post(),proof); assert.deepEqual(await stock(),[8,23]);
 for (const t of ['public.sales','public.sale_empty_crate_returns','public.sale_empty_bottle_returns','private.checkout_complete_return_proofs']) assert.equal(await count(t),1);
 assert.deepEqual((await db.query('select crates,bottles from fixture_balance')).rows,[{crates:3,bottles:36}]);
});
for(const [name,setup,act] of [
 ['partial set',()=>open(Array(19).fill(radler)),()=>post()],
 ['incompatible bottle',()=>open([...Array(19).fill(radler),gold]),()=>post()],
 ['unsettled sale line',()=>open(undefined,11),()=>post()],
 ['stale release',()=>open(undefined,12,0),()=>post()],
 ['different tenant',()=>open(),()=>post(other)],
 ['wrong request',()=>open(),()=>post(depot,sale)],
 ['unproved extra return',()=>open(),()=>db.query('insert into public.sale_empty_bottle_returns values($1,$2,20,$3)',[sale,'catalogue-bottle:'+radler,depot])]
]) {
 await transaction('rejects '+name,async()=>{await setup();await assert.rejects(act);});
 assert.deepEqual(await stock(),[7,3]); assert.equal(await count('public.sales'),0);
}
await transaction('failed bottle write rolls back the sale, proof and earlier crate increment',async()=>{
 await db.exec("alter table public.empty_bottle_stock add constraint fixture_max check(quantity <= 10)");
 await open(); await assert.rejects(()=>post(),/fixture_max/);
});
assert.deepEqual(await stock(),[7,3]);
for(const t of ['public.sales','public.sale_empty_crate_returns','public.sale_empty_bottle_returns','private.checkout_complete_return_proofs']) assert.equal(await count(t),0);
await db.close();
