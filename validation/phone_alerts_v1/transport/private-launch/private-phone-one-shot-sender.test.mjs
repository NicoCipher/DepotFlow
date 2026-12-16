import assert from "node:assert/strict";
import { test } from "node:test";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { makePrivatePilotVapid, openPilotSubscription, privateOneShotSender,privateOnceFixtureSql } from "./private-phone-one-shot-sender.mjs";

const pinId="f5423eac-477d-4db1-b2a2-81c520b2b021", ownerId="aa542f8c-07d3-4f74-8490-ac5eeaa1aa10",
  depotId="4510f81e-bd89-4bee-9790-2c282e51c7cb",deviceId="4510aa1e-bd89-4bee-9790-2c282e51c7cb",
  workId="75b95bef-8899-4b7c-84f2-63bee6c14e7a";
const scope={pinId,ownerId,depotId,deviceId,deployment:"fixture_"+"e".repeat(24),origin:"https://synthetic-3167.app.github.dev"};
const contact="mailto:synthetic@example.test", contactMode="public-project-mail-v1";
const vapid=await makePrivatePilotVapid(contact,contactMode), sealKey=randomBytes(32).toString("base64url");
const fcm="https://fcm.googleapis.com/fcm/send/only_a_synthetic_fixture";
const s={endpoint:fcm,p256dh:vapid.publicKey,auth:randomBytes(16).toString("base64url")};
const sha=(v)=>createHash("sha256").update(v).digest("hex");
function seal(message,binding=scope){
  const iv=randomBytes(12), c=createCipheriv("aes-256-gcm",Buffer.from(sealKey,"base64url"),iv);
  c.setAAD(Buffer.from(JSON.stringify([binding.deployment,binding.ownerId,binding.depotId,binding.deviceId])));
  const data=Buffer.concat([c.update(JSON.stringify(message),"utf8"),c.final()]);
  return Buffer.concat([iv,c.getAuthTag(),data]).toString("base64url");
}
function setup({grant=true,postRead,unknownClaim=false,message=s,wrongHash,work=workId}={}){
  const now=1_900_000_000_000, recorder={sql:[],approvals:0,requests:0,cryptoReads:0};
  const db={off:false,consumed:false,armed:false,cutoff:now+60_000,version:3,currentPin:1};
  const row={pinRevision:1,consentRevision:3,sealed:seal(message),endpointHash:wrongHash??sha(message.endpoint)};
  async function sql(q){
    recorder.sql.push(q);
    if(q.startsWith("insert into")){
      if(db.armed||db.off)return "";
      db.armed=true;return work;
    }
    if(q.startsWith("select jsonb")){
      if(db.off||db.consumed)return "";
      return JSON.stringify(row);
    }
    assert.ok(q.startsWith("with pin as materialized"));
    assert.match(q,/for share of p.{1,1000}for share of m,b.{1,10000}for update of c/u);
    assert.match(q,/w\.consumed_at is null and w\.expires_at>clock_timestamp\(\)/u);
    if(db.off||db.consumed||db.version!==3||db.currentPin!==1)return "";
    db.consumed=true;
    if(unknownClaim)throw Error("opaque database error canary");
    return work;
  }
  function createTransport({enabled,readPending,consumeIfCurrent,loadVapid,request}){
    assert.equal(enabled,true);
    return async id=>{
      let x;
      try{x=await readPending(id);}catch{return {status:"held"};}
      if(!x)return {status:"held"};
      assert.equal(x.ownerId,ownerId);
      assert.equal(x.episodeId,id);
      assert.equal(x.consentRevision,x.bindingRevision);
      assert.equal(x.keys.p256dh,s.p256dh);
      assert.equal((await loadVapid()).privateKey,vapid.privateKey);
      recorder.cryptoReads++;
      await postRead?.(db);
      try{
        if(await consumeIfCurrent({...x})!==true)return {status:"held"};
      }catch{return {status:"uncertain-claim"};}
      return request(x.endpoint);
    };
  }
  const args={sql,scope,sealKey,vapid,reviewedContact:contact,contactMode,createTransport,clock:()=>now,nextId:()=>work,
    lease:{admit:()=>({origin:scope.origin,cutoff:db.cutoff})},authorizeOne:async()=>{recorder.approvals++;return grant;},
    request:async ep=>{assert.equal(ep,fcm);recorder.requests++;return {status:"accepted",secret:"canary"};}};
  return {db,recorder,args};
}
test("matching VAPID format and exact authenticated sealing; swapped device and corrupted hash fail",()=>{
  assert.equal(Buffer.from(vapid.publicKey,"base64url").length,65);
  assert.equal(Buffer.from(vapid.privateKey,"base64url").length,32);
  const bindings={sealed:seal(s),endpointHash:sha(s.endpoint),sealKey,scope};
  assert.deepEqual(openPilotSubscription(bindings),{endpoint:fcm,keys:{p256dh:s.p256dh,auth:s.auth}});
  assert.equal(openPilotSubscription({...bindings,scope:{...scope,deviceId:pinId}}),null);
  assert.equal(openPilotSubscription({...bindings,endpointHash:"0".repeat(64)}),null);
});
test("one preview pin can claim once across independent workers and reports only a result label",async()=>{
  const f=setup(), a=privateOneShotSender(f.args), b=privateOneShotSender(f.args);
  const result=await Promise.all([a(),a(),b()]);
  assert.deepEqual(result,[{status:"accepted"},{status:"held"},{status:"held"}]);
  assert.equal(f.recorder.requests,1);assert.equal(f.db.consumed,true);
  assert.match(privateOnceFixtureSql,/pin_id uuid primary key/);
  assert.match(privateOnceFixtureSql,/from public,anon,authenticated,service_role/);
});
test("missing release, unknown commit, rotated consent and off always suppress provider request",async()=>{
  for(const [options,expected] of [
    [{grant:false},"held"],[{unknownClaim:true},"uncertain-claim"],
    [{postRead:db=>{db.off=true;}},"held"],[{postRead:db=>{db.version++;}},"held"],
    [{postRead:db=>{db.cutoff=0;}},"held"],
  ]){
    const f=setup(options);
    assert.deepEqual(await privateOneShotSender(f.args)(),{status:expected});
    assert.equal(f.recorder.requests,0);
    if(!options.grant&&options.grant===false)assert.equal(f.recorder.sql.length,0);
    if(options.unknownClaim)assert.equal(f.db.consumed,true);
  }
});
test("provider mismatch and substituted endpoint hash never reach the claim or network",async()=>{
  for(const options of [{message:{...s,endpoint:fcm+"?wrong"}},{message:{...s,endpoint:fcm.replace("fcm.googleapis.com","example.test")}},
    {wrongHash:"a".repeat(64)}]){
    const f=setup(options);
    assert.deepEqual(await privateOneShotSender(f.args)(),{status:"held"});
    assert.equal(f.recorder.requests,0);
    assert.ok(!f.recorder.sql.some(x=>x.startsWith("with")));
  }
});
test("unsupported origin and mismatched approved contact fail before any action",()=>{
  const f=setup();
  assert.throws(()=>privateOneShotSender({...f.args,scope:{...scope,origin:"https://prod.example.test"}}),/refused/);
  assert.throws(()=>privateOneShotSender({...f.args,reviewedContact:"mailto:wrong@example.test"}),/refused/);
  assert.deepEqual(f.recorder,{sql:[],approvals:0,requests:0,cryptoReads:0});
});