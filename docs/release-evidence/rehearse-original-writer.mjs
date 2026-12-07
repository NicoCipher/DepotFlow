import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {wireSingleReturnForRehearsal} from "./attach-single-return-to-writer.mjs";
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
 if tg_argv[0]='crate' and key='${regular}' and new.quantity=1 then return new; end if;
 if tg_argv[0]='bottle' and key='Life' and new.quantity=12 then return new; end if;
 if not private.complete_checkout_return_proves(new.business_id,new.sale_id,tg_argv[0],key,new.quantity)
  then raise exception 'Unproved return'; end if;
 return new;
end $$;
create trigger fixture_proof_crate before insert on public.sale_empty_crate_returns
  for each row execute function fixture_proof_gate('crate');
create trigger fixture_proof_bottle before insert on public.sale_empty_bottle_returns
  for each row execute function fixture_proof_gate('bottle');
`);
await db.exec(`
create or replace function private.business_sale_context_matches(uuid,uuid) returns bool language sql stable
as $$ select $1::text=current_setting('depotflow.business_sale_business_id',true)
 and $2::text=current_setting('depotflow.business_sale_request_id',true)
 and auth.uid()::text=current_setting('depotflow.business_sale_actor_id',true) $$;
create table private.legacy_write_scope_gate(enabled bool);
create table private.business_sales_gate(enabled bool);
create table private.businesses(id uuid,status text,legacy_singleton bool);
create table private.business_memberships(business_id uuid,user_id uuid,member_kind text,status text);
create table private.stock_receipts(business_id uuid,request_id uuid);
insert into private.legacy_write_scope_gate values(true);
insert into private.business_sales_gate values(true);
insert into private.businesses values('${depot}','active',null);
insert into private.business_memberships values('${depot}','${depot}','owner','active');
create table public.business_profiles(business_id uuid);
insert into public.business_profiles values('${depot}');
create table public.customers(id uuid,business_id uuid,archived_at timestamptz,empties_deposit_required bool);
insert into public.customers values('${other}','${depot}',null,true);
create table public.money_owed(customer_id uuid primary key,amount int,business_id uuid);
create table public.stock(product_id uuid,business_id uuid,total_bottles int);
insert into public.stock values('${product}','${depot}',48);
create table public.stock_movements(product_id uuid,movement_type text,quantity_change int,resulting_stock int,business_date date,
  request_id uuid,crates int,loose_bottles int,bottles_per_crate int,product_name text,crate_type_id uuid,sale_id uuid,business_id uuid);
create table public.crate_obligations(customer_id uuid,crate_type_id uuid,crate_type text,quantity int,business_id uuid,unique(customer_id,crate_type_id));
create table public.bottle_obligations(customer_id uuid,bottle_type text,quantity int,business_id uuid,unique(customer_id,bottle_type));
create table public.sale_empty_decisions(sale_id uuid,customer_id uuid,product_id uuid,product_name text,kind text,
  returned_type text,returned_name text,owed_type text,owed_name text,quantity int,decision text,business_id uuid);
alter table public.products add column name text,add column size text,add column crate_type text,add column full_crate_price int,
  add column half_crate_price int,add column quarter_crate_price int,add column bottle_price int;
update public.products set name='Goldberg',size='60 cl',crate_type='Regular NB',full_crate_price=10000,bottle_price=900;
alter table public.crate_types add column is_legacy boolean default false;
alter table public.sales alter column id set default gen_random_uuid(),add column customer_id uuid,add column total_amount int,
  add column paid_amount int,add column business_date date,add column payment_method text;
alter table public.sale_items alter column id set default gen_random_uuid(),add column bottles_per_crate int,add column line_total int,
  add column bottles_returnable bool,add column crate_type text,add column bottle_type text,add column whole_crates int;
`);
const source=await readFile(process.argv[2],'utf8');
const exactValidator=source.slice(source.indexOf('CREATE OR REPLACE FUNCTION private.check_business_sale_empty_choices'),source.indexOf('CREATE OR REPLACE FUNCTION private.save_business_sale_v2'));
await db.exec("create table public.crate_swap_rules(business_id uuid,owed_crate_type_id uuid,returned_crate_type_id uuid)");
await db.exec(exactValidator);
await db.exec(wireSingleReturnForRehearsal(source));
const line={productId:product,quantity:{crates:1,fraction:0,bottles:0},returnedCrates:1,returnedBottles:12,
 expected:{full:10000,half:null,quarter:null,bottle:900,size:12,crate:regular,returnable:true,bottleType:'Goldberg'},
 completeReturnSet:{version:1,owedProductId:product,offeredCatalogueId:radler,crateTypeId:crate,bottles:Array(20).fill(radler)}};
const save=async(l=line,paid=10000,crates=[],bottles=[])=>(await db.query(
 "select private.save_business_sale_v2($1,$2,$3,current_date,$4,'cash',$5,$6,$7) result",
 [depot,request,other,paid,Array.isArray(l)?l:[l],crates,bottles])).rows[0].result;
const snapshot=async()=>(await db.query(`select
 (select count(*)::int from public.sales) sales,
 (select count(*)::int from private.checkout_complete_return_proofs) proofs,
 (select count(*)::int from public.crate_obligations) crates_owed,
 (select count(*)::int from public.bottle_obligations) bottles_owed,
 (select count(*)::int from public.money_owed) money_owed,
 (select quantity from public.empty_crate_stock) crates,
 (select quantity from public.empty_bottle_stock) empties,
 (select total_bottles from public.stock) drink_stock`)).rows[0];
const start={sales:0,proofs:0,crates_owed:0,bottles_owed:0,money_owed:0,crates:7,empties:3,drink_stock:48};
await db.exec('begin');
const saved=await save();
assert.equal(saved.total,10000); assert.equal(saved.owing,0);
assert.equal((await save()).id,saved.id);
assert.deepEqual(await snapshot(),{...start,sales:1,proofs:1,crates:8,empties:23,drink_stock:36});
console.log('PASS original sale writer records sale, stock movement, return proof and no shortage, once');
await db.exec('rollback');
async function reject(name,fn,pattern){
 await db.exec('begin');
 await assert.rejects(fn,pattern);
 await db.exec('rollback');
 assert.deepEqual(await snapshot(),start);
 console.log('PASS '+name);
}
await reject('mixed complete and ordinary paths cannot post the same return twice',
 ()=>save(line,10000,[{crateTypeId:crate,quantity:1}]),/Ordinary returns need their own/);
await reject('partial return cannot bypass current-sale shortage',()=>save({...line,completeReturnSet:{...line.completeReturnSet,bottles:Array(19).fill(radler)}}));
await reject('stale price still rejects the original sale',()=>save({...line,expected:{...line.expected,full:9800}}),/Price or product details changed/);
await reject('overpayment still rejects the original sale',()=>save(line,10100),/Amount paid cannot exceed/);
await reject('ordinary unreturned sale still respects first-customer deposit guard',()=>{
 const {completeReturnSet,...normal}=line; return save({...normal,returnedCrates:0,returnedBottles:0});
},/requires an empties deposit/);
await reject('failure after writing the sale and crate rolls back both',async()=>{
 await db.exec('alter table public.empty_bottle_stock add constraint fixture_max check(quantity<=10)');
 return save();
},/fixture_max/);

const ordinary={...line,productId:second,returnedCrates:0,returnedBottles:0,expected:{...line.expected,full:6000,bottleType:'Life'}};
delete ordinary.completeReturnSet;
await db.exec(`insert into public.products(business_id,id,bottles_returnable,bottle_type,is_active,crate_type_id,bottles_per_crate,name,size,crate_type,full_crate_price,bottle_price)
 values('${depot}','${second}',true,'Life',true,'${regular}',12,'Life','60 cl','Regular NB',6000,900);
 insert into public.stock values('${second}','${depot}',36);`);
await db.exec('begin');
await assert.rejects(()=>save([ordinary,line],16000),/requires an empties deposit/);
await db.exec('rollback');
console.log('PASS a separate shortage still requires a deposit when a swap line is fully settled');
await db.exec('begin');
const withOrdinary={...ordinary,returnedCrates:1,returnedBottles:12};
const two=await save([withOrdinary,line],16000,[{crateTypeId:regular,quantity:1}],[{bottleType:'Life',quantity:12}]);
assert.equal(two.total,16000);
assert.equal((await db.query('select count(*)::int c from public.sale_items')).rows[0].c,2);
assert.equal((await db.query('select count(*)::int c from private.checkout_complete_return_proofs')).rows[0].c,1);
assert.equal((await db.query('select sum(quantity)::int c from public.sale_empty_bottle_returns')).rows[0].c,32);
assert.equal((await db.query('select count(*)::int c from public.bottle_obligations')).rows[0].c,0);
await db.exec('rollback');
console.log('PASS ordinary and complete returns settle separate sale lines in one sale');
await db.close();
