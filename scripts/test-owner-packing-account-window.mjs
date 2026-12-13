import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";

// Small disposable schema to force tied cursor positions and multiple pages.
const db=new PGlite();
const id=n=>"a7320000-0000-4000-9000-"+String(n).padStart(12,"0");
const [d,c,owner,foreign,otherDepot,otherCustomer]=[1,2,3,4,5,6].map(id);
try {
 await db.exec("create schema private; create schema auth; create role anon; create role authenticated; create role service_role; "+
  "create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;"+
  "create table private.businesses(id uuid primary key,status text,legacy_singleton boolean);"+
  "create table private.business_memberships(business_id uuid,user_id uuid,member_kind text,status text);"+
  "create table public.customers(business_id uuid,id uuid);"+
  "create table private.packing_crate_loans(business_id uuid,customer_id uuid,sale_id uuid,crate_type_id uuid,"+
  "crate_label text,issued integer,returned integer,created_at timestamptz,primary key(business_id,sale_id,crate_type_id));");
 await db.exec(fs.readFileSync(new URL("../docs/release-evidence/candidate-owner-packing-account-summary.sql",import.meta.url),"utf8"));
 for(const [depot,customer,actor] of [[d,c,owner],[otherDepot,otherCustomer,foreign]]){
  await db.query("insert into private.businesses values($1,'active',null)",[depot]);
  await db.query("insert into public.customers values($1,$2)",[depot,customer]);
  await db.query("insert into private.business_memberships values($1,$2,'owner','active')",[depot,actor]);
  for(let i=0;i<26;i++) {
   await db.query("insert into private.packing_crate_loans values($1,$2,$3,$4,'Crate',2,$5,'2026-12-13T11:00:00Z')",
    [depot,customer,id(20+Math.floor(i/2)),id(60+i),i===25?2:0]);
  }
 }
 const value=(await db.query("select count(*)::int n from private.packing_crate_loans")).rows[0].n;
 await db.exec("set role authenticated");
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
 const read=async(cursor)=> (await db.query("select public.owner_packing_account_summary($1,$2,$3,$4,$5) r",
  [d,c,cursor?.at??null,cursor?.saleId??null,cursor?.crateTypeId??null])).rows[0].r;
 const first=await read();
 const second=await read(first.next);
 const third=await read(second.next);
 assert.deepEqual([first,second,third].map(p=>[p.outstandingCrates,p.outstandingLoans,p.loans.length]),
  [[50,25,12],[50,25,12],[50,25,1]]);
 assert.equal(third.next,null);
 assert.deepEqual([first,second,third].flatMap(p=>p.loans.map(row=>row.crateTypeId)),
  Array.from({length:25},(_,i)=>id(60+i)));
 await assert.rejects(db.query("select public.owner_packing_account_summary($1,$2)",[otherDepot,otherCustomer]),/Packing account unavailable/);
 await assert.rejects(db.query("select public.owner_packing_account_summary($1,$2)",[d,otherCustomer]),/Packing account unavailable/);
 await db.exec("reset role");
 assert.equal((await db.query("select count(*)::int n from private.packing_crate_loans")).rows[0].n,value);
 console.log("PASS: packing account keeps the exact full balance with tied cursor positions, bounded pages, and depot isolation.");
} finally { await db.close(); }
