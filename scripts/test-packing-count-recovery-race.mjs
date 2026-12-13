import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import EmbeddedPostgres from "embedded-postgres";
// Local-only integration rehearsal. PACKING_ROOT defaults to the #398 checkout;
// COUNT_RECOVERY_ROOT must be the separate #403 checkout at 7d5b338b733ed386d3da97887ba3ae7124532f50.
// Use a temporary directory with embedded-postgres installed. No external DB URL.
const packingRoot=resolve(process.env.PACKING_ROOT ?? process.cwd());
const pinnedRecovery="7d5b338b733ed386d3da97887ba3ae7124532f50";
if (!process.env.COUNT_RECOVERY_ROOT || process.env.COUNT_RECOVERY_SOURCE !== pinnedRecovery)
  throw new Error("Use the exact separate #403 fixture source and record its pinned SHA");
const recoveryRoot=resolve(process.env.COUNT_RECOVERY_ROOT);
const recoverySQL = [];
for (const [name, digest] of [
  ["check", "36fda14735c306984a8d321d68623b14430523e13e984b7898973a22aa5039f5"],
  ["close", "cc9d34b4a01ceb4ed23039931520c7c00c526e482e05823033fdd64852d55374"],
]) {
  const sql=await readFile(join(recoveryRoot,`docs/release-evidence/candidate-${name}-business-empty-crate-count.sql`));
  assert.equal(createHash("sha256").update(sql).digest("hex"),digest,`Unexpected #403 ${name} fixture source`);
  recoverySQL.push(sql.toString("utf8"));
}
const socket=createServer().listen(0,"127.0.0.1");
await once(socket,"listening");
const {port}=socket.address();
await new Promise(resolve=>socket.close(resolve));
const directory=await mkdtemp(join(tmpdir(),"df-local-count-db-"));
const server=new EmbeddedPostgres({databaseDir:directory,user:"postgres",password:"synthetic-only",port,persistent:false,onLog:()=>{},onError:line=>console.error(line)});
const d='00000000-0000-4000-9000-000000000001', t='00000000-0000-4000-9000-000000000002',
 actor='00000000-0000-4000-9000-000000000003', date='2026-12-13';
const req=n=>'00000000-0000-4000-9000-'+String(n).padStart(12,'0');
const c=[];
try{
 await server.initialise();
 await appendFile(join(directory,"postgresql.conf"),"\nunix_socket_directories = ''\nlisten_addresses = '127.0.0.1'\n");
 await server.start();
 c.push(server.getPgClient(),server.getPgClient(),server.getPgClient());
 await Promise.all(c.map(x=>x.connect()));
 const [a,b,o]=c;
 const sql=x=>o.query(x);
 await sql(`
 create role anon; create role authenticated; create role service_role;
 create schema auth; create schema private;
 create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table private.businesses(id uuid primary key,status text,legacy_singleton boolean);
 create table private.business_memberships(business_id uuid,user_id uuid,member_kind text,status text);
 create table private.legacy_write_scope_gate(enabled boolean); insert into private.legacy_write_scope_gate values(true);
 create table public.crate_types(id uuid primary key,business_id uuid,name text,is_legacy boolean,unique(business_id,id));
 create table public.empty_crate_stock(crate_type_id uuid primary key,crate_type text,business_id uuid,quantity integer,
  constraint tenant_crate_fk foreign key(business_id,crate_type_id) references public.crate_types(business_id,id));
 create table private.packing_bare_crate_stock(business_id uuid,crate_type_id uuid,quantity integer,primary key(business_id,crate_type_id));
 `);
 const old=await readFile(join(packingRoot,"supabase/migrations/20261017140500_stage_tenant_empty_crate_count.sql"),"utf8");
 const lock=await readFile(join(packingRoot,"supabase/migrations/20261018100000_serialize_physical_opening_vs_count.sql"),"utf8");
 await sql(old.slice(old.indexOf("create table private.business_crate_count_gate"),old.indexOf("-- Extend ONLY")));
 const anchor="  select quantity into v_previous from public.empty_crate_stock";
 // Read the exact crate lock from the original rewriter, not a reimplementation.
 const lockMatch=lock.match(/\$guard\$\n  -- Serialize with setup opening's NEVER-COUNTED check, including zero\.\n  perform pg_catalog.pg_advisory_xact_lock\(\n    pg_catalog.hashtextextended\(\n      'crate:'[^$]+\$guard\$/);
 assert.ok(lockMatch);
 const lockSql=lockMatch[0].slice(7,-7);
 assert.ok(lockSql.includes("'crate:'"));
 await sql(old.slice(old.indexOf("create function public.count_business_empty_crates"),old.lastIndexOf("commit;")).replace(anchor,lockSql+anchor));
 await sql("grant execute on function public.count_business_empty_crates(uuid,uuid,uuid,integer,integer,date) to authenticated");
 const revision=await readFile(join(packingRoot,"docs/release-evidence/candidate-packing-source-revision.sql"),"utf8");
 await sql(revision.slice(revision.indexOf("alter table public.empty_crate_stock"),revision.indexOf("create table private.packing_source_review_revision")));
 const p=path=>readFile(path,"utf8").then(sql);
 await p(join(packingRoot,"docs/release-evidence/candidate-count-physical-crates-with-packing.sql"));
 for (const recovery of recoverySQL) await sql(recovery);
 await p(join(packingRoot,"docs/release-evidence/candidate-compose-crate-count-recovery.sql"));
 await sql(`insert into auth.users values ('${actor}'); insert into private.businesses values ('${d}','active',null);
 insert into private.business_memberships values ('${d}','${actor}','owner','active');
 insert into public.crate_types values ('${t}','${d}','Demo crate',false);
 insert into public.empty_crate_stock(crate_type_id,crate_type,business_id,quantity) values ('${t}','Demo crate','${d}',2);
 insert into private.packing_bare_crate_stock(business_id,crate_type_id,quantity) values ('${d}','${t}',1);
 update private.business_crate_count_gate set enabled=true;`);
 const session=client=>client.query(`begin; set local statement_timeout='8s'; set local "request.jwt.claim.sub"='${actor}';`);
 const stock=async()=> (await sql("select o.quantity, o.packing_count_revision, p.quantity as packing, p.packing_count_revision as packrev from public.empty_crate_stock o, private.packing_bare_crate_stock p")).rows[0];
 const save=async(client,id,total,counts)=> (await client.query("select private.count_physical_crates_with_packing($1,$2,$3,$4,$5,$6,$7,$8,$9) as r",[d,id,t,date,total,counts.quantity,counts.packing_count_revision,counts.packing,counts.packrev])).rows[0].r;
 const read=async(client,id,action)=> (await client.query(`select public.${action}_business_empty_crate_count($1,$2) as r`,[d,id])).rows[0].r;
 const waitFor=async(waiter,holder)=>{
  for(let i=0;i<100;i++){
   if((await o.query("select $2::integer=any(pg_blocking_pids($1::integer)) as b",[waiter.processID,holder.processID])).rows[0].b)return;
   await delay(25);
  }
  assert.fail("Did not observe the request advisory lock wait");
 };
 await session(a); await session(b);
 const before=await stock();
 const saved=await save(a,req(4),4,before);
 await b.query("set local role authenticated");
 const close=read(b,req(4),"close");
 await waitFor(b,a); await a.query("commit");
 assert.deepEqual(await close,{...saved,status:"recorded",businessDate:date});
 await b.query("commit");
 const after=await stock();
 await session(a); await session(b);
 await a.query("set local role authenticated");
 assert.equal((await read(a,req(5),"close")).status,"closed");
 const trying=save(b,req(5),99,after).then(()=>null,error=>error);
 await waitFor(b,a); await a.query("commit");
 const blocked=await trying;
 assert.equal(blocked?.code,"23514");
 await b.query("rollback");
 assert.deepEqual(await stock(),after);
 assert.deepEqual((await sql(`select
   (select count(*)::int from private.business_empty_crate_counts) ordinary,
   (select count(*)::int from private.combined_physical_crate_counts) combined,
   (select count(*)::int from private.combined_crate_count_context) context,
   (select count(*)::int from private.business_empty_crate_count_fences) closed`)).rows[0],{ordinary:1,combined:1,context:0,closed:1});
 await session(a); await a.query("set local role authenticated");
 assert.deepEqual(await read(a,req(4),"check"),{...saved,status:"recorded",businessDate:date});
 await a.query("commit");
 console.log("PASS exact candidate composition: save-first close/check return dated full receipt; close-first blocks late save and leaves both stock rows and ledgers unchanged.");
} finally{
 await Promise.allSettled(c.map(p=>p.end()));
 await server.stop().catch(()=>{});
 await rm(directory,{recursive:true,force:true});
}
