// Run in a disposable directory with the adjacent SQL file and the pinned PGlite version installed.
// This is not an app dependency or a production migration. The fixture mirrors only the relevant columns.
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
const identity=async(d=depot,v=1,c=radler,k=crate)=>(await db.query(
  'select * from private.shared_return_bottle_identity($1,$2,$3,$4)',[d,v,c,k])).rows;
const checks=[
 ['returned catalogue item does not need a selling product',async()=>assert.deepEqual(await identity(),[
   {stock_key:'catalogue-bottle:'+radler,display_name:'Star Radler',catalogue_id:radler}])],
 ['same catalogue reuses its verified ledger key',async()=>assert.equal((await identity(depot,1,gold,regular))[0].stock_key,'Goldberg')],
 ['cross-depot, wrong crate and future revision reject',async()=>{
   assert.deepEqual(await identity(other),[]); assert.deepEqual(await identity(depot,1,radler,regular),[]);
   assert.deepEqual(await identity(depot,2),[]);
 }],
 ['physical pocket mismatch rejects',async()=>{await db.query('update public.crate_types set pocket_count=24 where id=$1',[crate]);assert.deepEqual(await identity(),[]);}],
 ['ambiguous legacy key rejects rather than combining balances',async()=>{
   await db.query('insert into public.products values($1,$2,true,null,$3,false)',[depot,second,'Goldberg']);
   assert.deepEqual(await identity(depot,1,gold,regular),[]);
 }],
 ['retired verified product keeps stable ledger key',async()=>{
   await db.query('update public.products set is_active=false where id=$1',[product]);
   assert.equal((await identity(depot,1,gold,regular))[0].stock_key,'Goldberg');
 }],
 ['future assortment setup cannot silently split an existing canonical balance',async()=>{
   await db.query('insert into public.empty_bottle_stock values($1,$2,20)',[depot,'catalogue-bottle:'+radler]);
   await db.query('insert into public.products values($1,$2,true,$3,$4,true)',[depot,second,radler,'Radler']);
   await db.query('insert into private.depot_drink_reference_links values($1,$2,1,$3)',[depot,second,radler]);
   assert.deepEqual(await identity(),[]);
 }],
 ['unverified selling identity fails closed',async()=>{
   await db.query('delete from private.depot_drink_reference_links where product_id=$1',[product]);
   assert.deepEqual(await identity(depot,1,gold,regular),[]);
 }],
 ['application roles cannot execute private resolver',async()=>{
   for (const role of ['anon','authenticated','service_role']){
     const r=await db.query("select has_function_privilege($1,'private.shared_return_bottle_identity(uuid,integer,uuid,uuid)','execute') ok",[role]);
     assert.equal(r.rows[0].ok,false);
   }
 }]
];
for(const [name,test] of checks){
 await db.exec('begin'); try{await test();console.log('PASS:',name);} finally{await db.exec('rollback');}
}
await db.close();
// PGlite version used: 0.6.1
