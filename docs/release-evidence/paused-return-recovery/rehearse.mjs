import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Default is in-memory WASM PostgreSQL. Optional native mode initializes a
// fresh, throwaway loopback cluster for the two-connection MVCC assertion.
// Neither mode takes an external database URL.
async function fixtureDatabase() {
  const nativeModule=process.env.DEPOTFLOW_TEST_EMBEDDED_PG_MODULE;
  if(!nativeModule){
    const {PGlite}=await import(process.env.DEPOTFLOW_TEST_PGLITE_MODULE||"@electric-sql/pglite");
    return new PGlite();
  }
  const {default:EmbeddedPostgres}=await import(nativeModule);
  const {appendFile,mkdtemp,rm}=await import("node:fs/promises");
  const {createServer}=await import("node:net");
  const {once}=await import("node:events");
  const socket=createServer().listen(0,"127.0.0.1");
  await once(socket,"listening");
  const {port}=socket.address();
  await new Promise((resolve,reject)=>socket.close(error=>error?reject(error):resolve()));
  const directory=await mkdtemp("/tmp/depotflow-return-recovery-");
  const cluster=new EmbeddedPostgres({databaseDir:directory,user:"postgres",password:"fixture-only",
    port,persistent:false,onLog:()=>{}});
  let started=false, primary, observer;
  try {
    await cluster.initialise();
    await appendFile(directory+"/postgresql.conf","\nlisten_addresses='127.0.0.1'\nunix_socket_directories=''\n");
    await cluster.start();
    started=true;
    primary=cluster.getPgClient("postgres","127.0.0.1");
    observer=cluster.getPgClient("postgres","127.0.0.1");
    await Promise.all([primary.connect(),observer.connect()]);
  } catch (error) {
    await Promise.allSettled([primary?.end(),observer?.end()]);
    if(started)await cluster.stop();
    else await rm(directory,{recursive:true,force:true});
    throw error;
  }
  return {observer,exec:sql=>primary.query(sql),query:(...args)=>primary.query(...args),
    close:async()=>{try{await Promise.all([primary.end(),observer.end()]);}finally{await cluster.stop();}}};
}
const db=await fixtureDatabase();
const load=async name=>readFile(new URL(name,import.meta.url),"utf8");
const exec=sql=>db.exec(sql);
const row=async (sql,values=[])=> (await db.query(sql,values)).rows[0];
async function asRole(role,fn) {
  await exec("set role "+role);
  try{return await fn();}
  finally{await exec("reset role");}
}
const d="8f010000-0000-4000-8000-000000000001", otherDepot="8f010000-0000-4000-8000-000000000002";
const a="8f020000-0000-4000-8000-000000000001", otherOwner="8f020000-0000-4000-8000-000000000002";
const c="8f030000-0000-4000-8000-000000000001", otherCustomer="8f030000-0000-4000-8000-000000000002";
const crate="8f040000-0000-4000-8000-000000000001";
const req="8f050000-0000-4000-8000-000000000001", never="8f050000-0000-4000-8000-000000000002",
  legacy="8f050000-0000-4000-8000-000000000003", noCredit="8f050000-0000-4000-8000-000000000004";
const dt="2020-01-01";
const bare=[{crateId:crate,quantity:4}], loose=[{bottleType:"Fixture",quantity:3}];
const bottleCredits=[{bottleType:"Fixture",quantity:1,fromFullSets:0,expectedOwed:7}];
const crateCredit={crateId:crate,expectedOwed:5,quantity:2};
const j=x=>x===null?null:JSON.stringify(x);
const args=(opts={})=>{
  const v={depot:d,customer:c,request:req,date:dt,complete:[],bare,loose,bottleCredits,crateCredit,...opts};
  return [v.depot,v.customer,v.request,v.date,j(v.complete),j(v.bare),j(v.loose),j(v.bottleCredits),j(v.crateCredit)];
};
const argSQL="$1::uuid,$2::uuid,$3::uuid,$4::date,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb";
const write=opts=>asRole("authenticated",()=>row(`select public.record_customer_return_v2(${argSQL},$9::jsonb) as result`,args(opts)));
const actor=async id=>row("select set_config('fixture.actor',$1,false)",[id]);
async function recover(opts={}) {
  await exec("begin read only");
  try{
    const fixture=(await row(`select pg_temp.lookup_saved_return(${argSQL},$9::jsonb) as result`,args(opts))).result;
    await exec("set local role authenticated");
    const facade=(await row(`select public.find_paused_customer_return_v2(${argSQL},$9::jsonb) as result`,args(opts))).result;
    assert.deepEqual(facade,fixture,"Read-only authenticated facade must agree with the no-grants fixture");
    return facade;
  } finally{await exec("rollback");}
}
const ledger=()=>row(`select
  (select count(*)::int from private.customer_empty_intake_receipts) receipts,
  (select count(*)::int from private.customer_return_v2_stock_receipts) markers,
  (select count(*)::int from private.customer_return_v2_crate_credit) credits,
  (select quantity from public.empty_crate_stock where crate_type_id='${crate}') bare,
  (select quantity from public.empty_bottle_stock where business_id='${d}') loose,
  (select quantity from public.crate_obligations where crate_type_id='${crate}') crate_owed,
  (select quantity from public.bottle_obligations where business_id='${d}') bottles_owed
`);
try {
  // Minimal synthetic substrate. Load the repository's existing exact intakes
  // and V2 writers (including guarded physical triggers) without any hosted DB.
  await exec(`
    create role anon; create role authenticated; create role service_role;
    create schema private; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('fixture.actor',true),'')::uuid $$;
    create table private.businesses(id uuid primary key,status text,legacy_singleton boolean);
    create table private.business_memberships(business_id uuid,user_id uuid,member_kind text,status text);
    create table public.customers(business_id uuid,id uuid,archived_at timestamptz,primary key(business_id,id));
    create table public.crate_types(business_id uuid,id uuid primary key,name text,is_legacy boolean,empty_family text);
    create table public.products(business_id uuid,bottle_type text,bottles_returnable boolean,crate_type_id uuid);
    create table public.empty_crate_stock(business_id uuid,crate_type text,crate_type_id uuid unique,quantity int);
    create table public.empty_bottle_stock(business_id uuid,bottle_type text,stock_id uuid,quantity int,unique(business_id,bottle_type));
    create table public.crate_obligations(business_id uuid,customer_id uuid,crate_type_id uuid,crate_type text,quantity int);
    create table public.bottle_obligations(business_id uuid,customer_id uuid,bottle_type text,quantity int);
    create function private.scope_legacy_operational_write() returns trigger
    language plpgsql security definer set search_path='' as $guard$
    declare v_business uuid;
    begin
      select g.business_id into v_business from (select null::uuid business_id) g;
      if tg_table_schema='public' and tg_table_name='stock_movements' and tg_op='INSERT' then
        return new;
      end if;
      raise exception 'Synthetic guard: no authorized write' using errcode='42501';
    end;
    $guard$;
    insert into private.businesses values ('${d}','active',null),('${otherDepot}','active',null);
    insert into private.business_memberships values
      ('${d}','${a}','owner','active'),('${d}','${otherOwner}','owner','active'),
      ('${otherDepot}','${a}','owner','active'),('${otherDepot}','${otherOwner}','owner','active');
    insert into public.customers values ('${d}','${c}',null),('${d}','${otherCustomer}',null),
      ('${otherDepot}','${c}',null);
    insert into public.crate_types values ('${d}','${crate}','Fixture crate',false,'NB');
    insert into public.products values ('${d}','Fixture',true,'${crate}');
    insert into public.crate_obligations values ('${d}','${c}','${crate}','Fixture crate',5);
    insert into public.bottle_obligations values ('${d}','${c}','Fixture',7);
  `);
  await exec(await load("../candidate-customer-empty-intake.sql"));
  await exec(await load("../candidate-fix-empty-intake-grouping.sql"));
  await exec(await load("../candidate-customer-return-v2.sql"));
  await exec(`
    create trigger fixture_guard before insert or update on public.empty_crate_stock
      for each row execute function private.scope_legacy_operational_write();
    create trigger fixture_guard before insert or update on public.empty_bottle_stock
      for each row execute function private.scope_legacy_operational_write();
    create trigger fixture_guard before update on public.crate_obligations
      for each row execute function private.scope_legacy_operational_write();
    create trigger fixture_guard before update on public.bottle_obligations
      for each row execute function private.scope_legacy_operational_write();
    insert into private.customer_return_v2_gate values ('${d}',true);
  `);
  await exec(await load("./lookup-fixture.sql"));
  // Mirror the original migration's schema USAGE in this synthetic database.
  await exec("grant usage on schema private to authenticated");
  await exec(await load("./candidate-paused-return-receipt.sql"));

  await actor(a);
  if(db.observer)await exec("begin; set local role authenticated");
  const before=(db.observer
    ? await row(`select public.record_customer_return_v2(${argSQL},$9::jsonb) as result`,args())
    : await write()).result;
  if(db.observer) {
    await db.observer.query(await load("./lookup-fixture.sql"));
    await db.observer.query("select set_config('fixture.actor',$1,false)",[a]);
    await db.observer.query("begin read only");
    try {
      await db.observer.query("set local statement_timeout='1500ms'");
      const hidden=await db.observer.query(
        `select pg_temp.lookup_saved_return(${argSQL},$9::jsonb) as result`,args());
      assert.equal(hidden.rows[0].result,null);
    } finally {await db.observer.query("rollback");}
    await exec("commit");
    console.log("PASS: a second native PostgreSQL connection could not confirm the uncommitted v2 return.");
  }
  assert.equal(before.stockPostingVersion,2);
  assert.equal(before.crateRemaining,3);
  await write({request:noCredit,bare:[],loose:[{bottleType:"Fixture",quantity:1}],bottleCredits:[],crateCredit:null});
  // An older receipt exists in the same journal but has no v2 proof.
  await row(`select private.record_customer_empty_intake(${argSQL})`,
    args({request:legacy,bottleCredits:[]}).slice(0,8));
  const openLedger=await ledger();
  assert.deepEqual(await recover(),{requestId:req,stockPostingVersion:2,crateCredit:2,crateRemaining:3});
  assert.equal(await recover({request:never}),null);
  assert.deepEqual(await ledger(),openLedger);
  await exec(`delete from private.customer_return_v2_gate where business_id='${d}'`);
  assert.equal(await recover(),null,"Missing enrolment cannot confirm the receipt");
  await exec(`insert into private.customer_return_v2_gate values ('${d}',false)`);
  const saved=await ledger();
  assert.deepEqual(saved,{receipts:3,markers:2,credits:1,bare:4,loose:4,crate_owed:3,bottles_owed:6});
  await assert.rejects(()=>write(),error=>error.code==="42501");
  await assert.rejects(()=>write({request:never}),error=>error.code==="42501");
  assert.deepEqual(await recover(),{requestId:req,stockPostingVersion:2,crateCredit:2,crateRemaining:3});
  assert.deepEqual(await recover({request:noCredit,bare:[],loose:[{bottleType:"Fixture",quantity:1}],bottleCredits:[],crateCredit:null}),
    {requestId:noCredit,stockPostingVersion:2});
  assert.deepEqual(await recover({crateCredit:{...crateCredit,crateId:crate.toUpperCase()}}),
    {requestId:req,stockPostingVersion:2,crateCredit:2,crateRemaining:3});

  for(const changed of [
    {request:never}, {request:legacy,bottleCredits:[],crateCredit:null},
    {depot:otherDepot}, {customer:otherCustomer}, {date:"2020-01-02"},
    {complete:[{brewery:"NB",quantity:1}]}, {bare:[{crateId:crate,quantity:3}]},
    {loose:[{bottleType:"Fixture",quantity:2}]}, {bottleCredits:[]},
    {crateCredit:null}, {crateCredit:{...crateCredit,expectedOwed:6}},
    {crateCredit:{...crateCredit,quantity:1}},
    {crateCredit:{...crateCredit,quantity:"2"}},
    {crateCredit:{...crateCredit,debug:true}},
  ]) assert.equal(await recover(changed),null,JSON.stringify(changed));

  await actor(otherOwner); // This co-owner can see public customer history.
  const history=await asRole("authenticated",()=>row(
    "select public.owner_customer_empty_intakes($1::uuid,$2::uuid) result",[d,c]
  ));
  assert.equal(history.result.some(x=>x.requestId===req),true);
  assert.equal(history.result.some(x=>x.stockPostingVersion===2),false);
  assert.equal(await recover(),null);
  await actor(""); assert.equal(await recover(),null);
  await actor(a);
  await exec(`update private.business_memberships set status='revoked' where business_id='${d}' and user_id='${a}'`);
  assert.equal(await recover(),null);
  await exec(`update private.business_memberships set status='active' where business_id='${d}' and user_id='${a}';
    update public.customers set archived_at=now() where business_id='${d}' and id='${c}'`);
  assert.equal(await recover(),null);
  assert.deepEqual(await ledger(),saved);

  const acl=await row(`select
    has_table_privilege('authenticated','private.customer_return_v2_stock_receipts','SELECT') marker_read,
    has_table_privilege('authenticated','private.customer_return_v2_crate_credit','SELECT') credit_read,
    exists (select from pg_proc p join pg_namespace n on p.pronamespace=n.oid
            where p.proname='lookup_saved_return' and n.nspname='public') public_recovery`);
  assert.deepEqual(acl,{marker_read:false,credit_read:false,public_recovery:false});
  console.log("PASS: open and paused exact recovery in read-only transactions, no mutation or public grant; withheld unknown, conflicting, older, cross-actor/depot/customer and revoked/archived results.");
} finally {
  await db.close();
}
