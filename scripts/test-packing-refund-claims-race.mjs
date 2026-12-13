import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import EmbeddedPostgres from "embedded-postgres";

// Run only against a new local database created below. No test accepts a URL.
const root=resolve(process.env.PACKING_ROOT ?? process.cwd());
const ordinarySQL=await readFile(join(root,"docs/release-evidence/candidate-deposit-refund-payout.sql"),"utf8");
const packingSQL=await readFile(join(root,"docs/release-evidence/candidate-packing-refund-record.sql"),"utf8");
const preflightSQL=await readFile(join(root,"docs/release-evidence/verify-packing-refund-claims-preflight.sql"),"utf8");
const socket=createServer().listen(0,"127.0.0.1");
await once(socket,"listening");
const {port}=socket.address();
await new Promise(resolve=>socket.close(resolve));
const directory=await mkdtemp(join(tmpdir(),"df-refund-claims-"));
const server=new EmbeddedPostgres({databaseDir:directory,user:"postgres",password:"synthetic-only",port,
 persistent:false,onLog:()=>{},onError:line=>console.error(line)});
const clients=[];
const id=n=>"a7930000-0000-4000-9000-"+String(n).padStart(12,"0");
const first=id(1), second=id(2), firstOwner=id(3), secondOwner=id(4), customer=id(5), sale=id(6), type=id(7);
const rejected=promise=>promise.then(()=>null,error=>error);
try {
 await server.initialise();
 await appendFile(join(directory,"postgresql.conf"),"\nunix_socket_directories = ''\nlisten_addresses = '127.0.0.1'\n");
 await server.start();
 clients.push(server.getPgClient(),server.getPgClient(),server.getPgClient());
 await Promise.all(clients.map(c=>c.connect()));
 const [a,b,o]=clients;
 const sql=query=>o.query(query);
 await sql("create role anon; create role authenticated; create role service_role; create schema private; create schema auth; " +
  "create table auth.users(id uuid primary key);"+
  "create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;"+
  "create table private.businesses(id uuid primary key,status text,legacy_singleton boolean);"+
  "create table private.business_memberships(business_id uuid,user_id uuid,member_kind text,status text);"+
  "create table private.deposit_return_credits(business_id uuid,request_id uuid,amount integer,primary key(business_id,request_id));"+
  "create table private.owner_packing_returns(business_id uuid,request_id uuid,primary key(business_id,request_id));"+
  "create table private.packing_crate_returns(business_id uuid,request_id uuid,sale_id uuid,crate_type_id uuid,refund_eligible integer);"+
  "create table private.packing_crate_loans(business_id uuid,sale_id uuid,crate_type_id uuid,customer_id uuid);"+
  "create function private.preview_owner_packing_return(uuid,uuid,uuid) returns jsonb language sql stable as $$select '[]'::jsonb$$;"+
  "create table private.packing_checkout_gate(business_id uuid primary key,enabled boolean not null);");
 await sql(ordinarySQL);
 for(const [depot,owner] of [[first,firstOwner],[second,secondOwner]]) {
   await o.query("insert into auth.users values($1)",[owner]);
   await o.query("insert into private.businesses values($1,'active',null)",[depot]);
   await o.query("insert into private.business_memberships values($1,$2,'owner','active')",[depot,owner]);
   await o.query("insert into private.packing_checkout_gate values($1,false)",[depot]);
   await o.query("insert into private.packing_crate_loans values($1,$2,$3,$4)",[depot,sale,type,customer]);
   for(let n=11;n<=18;n++){
    await o.query("insert into private.deposit_return_credits values($1,$2,100)",[depot,id(n)]);
    await o.query("insert into private.owner_packing_returns values($1,$2)",[depot,id(n+100)]);
    await o.query("insert into private.packing_crate_returns values($1,$2,$3,$4,100)",[depot,id(n+100),sale,type]);
   }
 }
 const begin=async(client,actor=firstOwner)=>{
   await client.query("begin; set local statement_timeout='10s'");
   await client.query("select set_config('request.jwt.claim.sub',$1,true)",[actor]);
 };
 const ordinary=async(client,n,ref,depot=first)=>(await client.query(
   "select private.record_owner_deposit_refund_payout($1,$2,$3,100,'transfer',$4) r",
   [depot,id(n),id(n+200),ref])).rows[0].r;
 const packing=async(client,n,ref)=>(await client.query(
   "select private.record_packing_refund_paid($1,$2,$3,$4,100,'transfer',$5) r",
   [first,customer,id(n+100),id(n+300),ref])).rows[0].r;
 const preflight=async()=> (await sql(preflightSQL)).find(entry=>entry.command==="SELECT").rows[0].preflight;
 const waitFor=async(waiter,holder)=>{
   for(let i=0;i<100;i++){
     if((await o.query("select $2::int=any(pg_blocking_pids($1::int)) as blocked",
       [waiter.processID,holder.processID])).rows[0].blocked)return;
     await delay(25);
   }
   assert.fail("Expected real cross-session PostgreSQL lock wait");
 };
 const counts=async(ref)=>(await o.query("select "+
   "(select count(*)::int from private.deposit_refund_payout_receipts where business_id=$1 and transfer_reference=$2) ordinary,"+
   "(select count(*)::int from private.packing_refund_paid where business_id=$1 and transfer_reference=$2) packing,"+
   "(select count(*)::int from private.depot_refund_transfer_claims where business_id=$1 and transfer_reference=$2) claims",
   [first,ref])).rows[0];
 // An ordinary refund already in flight must not be displaced by DDL. Failed
 // installation leaves no claim table or trigger; retry only here on fresh local evidence.
 await begin(a);
 const historical=await ordinary(a,11," before-claim ");
 assert.equal((await preflight()).state,"observed_write_activity");
 const blockedInstall=rejected(b.query(packingSQL));
 await waitFor(b,a);
 assert.equal((await blockedInstall)?.code,"55P03");
 await b.query("rollback");
 assert.equal((await sql("select to_regclass('private.depot_refund_transfer_claims') null_claims")).rows[0].null_claims,null);
 assert.equal((await sql("select count(*)::int n from pg_trigger where tgname='claim_ordinary_refund_transfer'")).rows[0].n,0);
 await a.query("commit");
 assert.deepEqual(await preflight(),{state:"preflight_clear_not_authorized",existingReferenceCount:1,
   suspectReferenceRows:0,duplicateNormalizedReferenceGroups:0,
   ordinaryIndexMatches:true,candidateObjectsPresent:false,observedRelationLocks:0});
 await sql("drop index private.deposit_refund_transfer_once");
 assert.equal((await preflight()).state,"index_drift");
 await sql("create unique index deposit_refund_transfer_once on private.deposit_refund_payout_receipts"+
   "(business_id,transfer_reference) where transfer_reference is not null");
 // Model a historic row from a drifted schema, not a production repair.
 const constraint=(await sql("select conname,pg_get_constraintdef(oid) as definition from pg_constraint "+
   "where conrelid='private.deposit_refund_payout_receipts'::regclass and contype='c' "+
   "and pg_get_constraintdef(oid) like '%transfer_reference%'")).rows[0];
 assert.match(constraint.conname,/^[a-z0-9_]+$/);
 await sql("alter table private.deposit_refund_payout_receipts drop constraint "+constraint.conname);
 await o.query("insert into private.deposit_refund_payout_receipts values($1,$2,$3,$4,100,'transfer','before-claim')",
   [first,id(18),id(218),firstOwner]);
 const dirty=await preflight();
 assert.equal(dirty.state,"historical_data_conflict");
 assert.equal(dirty.suspectReferenceRows,1);
 assert.equal(dirty.duplicateNormalizedReferenceGroups,1);
 assert.ok(!JSON.stringify(dirty).toLowerCase().includes("before-claim"));
 await o.query("delete from private.deposit_refund_payout_receipts where business_id=$1 and credit_request_id=$2",
   [first,id(18)]);
 await sql("alter table private.deposit_refund_payout_receipts add constraint "+constraint.conname+" "+constraint.definition);
 await sql(packingSQL);
 assert.equal((await preflight()).state,"already_present_or_partial");
 assert.deepEqual(await counts("BEFORE-CLAIM"),{ordinary:1,packing:0,claims:1});
 await begin(a);
 assert.deepEqual(await ordinary(a,11,"BEFORE-CLAIM"),historical);
 await a.query("commit");
 console.log("PASS: busy ordinary refund blocks installation, lock timeout rolls it back, and the original refund replays after installation.");

 for(const [i,winner] of ["ordinary","packing","rollback"].entries()){
   const ref="RACE-"+winner.toUpperCase(), n=12+i;
   await begin(a); await begin(b);
   const winningWrite=winner==="packing"?packing:ordinary;
   const waitingWrite=winner==="packing"?ordinary:packing;
   const saved=await winningWrite(a,n," "+ref.toLowerCase()+" ");
   const waiting=waitingWrite(b,n,ref).then(receipt=>({receipt}),error=>({error}));
   await waitFor(b,a);
   if(winner==="rollback"){
     await a.query("rollback");
     assert.equal((await waiting).receipt?.state,"owner_recorded");
     await b.query("commit");
     assert.deepEqual(await counts(ref),{ordinary:0,packing:1,claims:1});
   } else {
     await a.query("commit");
     assert.equal((await waiting).error?.code,"40001");
     await b.query("rollback");
     assert.deepEqual(await counts(ref),{ordinary:winner==="ordinary"?1:0,packing:winner==="packing"?1:0,claims:1});
     await begin(a);
     assert.deepEqual(await winningWrite(a,n,ref),saved);
     await a.query("commit");
     await begin(b);
     assert.equal((await waitingWrite(b,n,ref+"-NEW")).state,"owner_recorded");
     await b.query("commit");
   }
 }
 // Packing issuance was never enabled. A second depot can use its own
 // reference; an owner cannot post into a depot they do not control.
 await begin(a);
 assert.equal((await rejected(ordinary(a,15,"RACE-ORDINARY",second)))?.code,"42501");
 await a.query("rollback");
 await begin(b,secondOwner);
 assert.equal((await ordinary(b,15,"RACE-ORDINARY",second)).state,"owner_recorded");
 await b.query("commit");
 assert.equal((await sql("select count(*)::int n from private.packing_checkout_gate where enabled")).rows[0].n,0);
 for(const role of ["anon","authenticated","service_role"]) {
   const checks=await o.query("select "+
     "has_table_privilege($1,'private.depot_refund_transfer_claims','SELECT, INSERT') as direct_claim,"+
     "has_function_privilege($1,'private.record_packing_refund_paid(uuid,uuid,uuid,uuid,integer,text,text)','EXECUTE') as direct_refund",
     [role]);
   assert.deepEqual(checks.rows[0],{direct_claim:false,direct_refund:false});
 }
 console.log("PASS: both refund arrival orders claim once; rollback releases the reference; grants and paused issuance remain unchanged.");
} finally {
 await Promise.allSettled(clients.map(c=>c.end()));
 await server.stop().catch(()=>{});
 await rm(directory,{recursive:true,force:true});
}
