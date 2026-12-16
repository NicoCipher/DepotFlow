// Review-only #451 pilot sender seam. The existing phone launcher does not import this file.
// All SQL is for the exact disposable enrollment schema, never a deployed migration.
import { createDecipheriv, createHash, randomUUID, webcrypto } from "node:crypto";
import { isPrivatePilotVapidSubject } from "../private-pilot-vapid-contact.mjs";

const schema="phone_enrollment_stage";
const table=schema+".pilot_single_send";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const fixture=/^fixture_[a-f0-9]{24}$/u;
const privateOrigin=/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,55}[a-z0-9])?-3167\.app\.github\.dev$/u;
const hash=/^[a-f0-9]{64}$/u;
const json=(s)=>JSON.parse(s);
const held=()=>({status:"held"});
const integer=(n)=>Number.isSafeInteger(n)&&n>0;
const q=(s)=>"'"+String(s).replaceAll("'","''")+"'";
const endpoint=s=>typeof s==="string"&&
  /^https:\/\/fcm\.googleapis\.com\/fcm\/send\/[A-Za-z0-9_:-]{16,320}$/u.test(s)&&
  new URL(s).href===s;
const base64url=(x,n)=>{
  if(typeof x!=="string"||x.length>88||!/^[A-Za-z0-9_-]+$/u.test(x))return null;
  const b=Buffer.from(x,"base64url");
  return b.length===n&&b.toString("base64url")===x?b:null;
};
const digest=(s)=>createHash("sha256").update(s).digest("hex");
const exactUuid=(v)=>typeof v==="string"&&uuid.test(v);
export const privateOnceFixtureSql="create table "+table+" ("+
  "pin_id uuid primary key references "+schema+".preview_pin(id), "+
  "work_id uuid not null unique, expires_at timestamptz not null check(isfinite(expires_at)), "+
  "consumed_at timestamptz check(isfinite(consumed_at))); "+
  "alter table "+table+" enable row level security; "+
  "revoke all on "+table+" from public,anon,authenticated,service_role;";

export async function makePrivatePilotVapid(subject,contactMode){
  if(!isPrivatePilotVapidSubject(subject,contactMode))throw Error("Pilot contact refused");
  const pair=await webcrypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const publicKey=Buffer.from(await webcrypto.subtle.exportKey("raw",pair.publicKey)).toString("base64url");
  const {d:privateKey}=await webcrypto.subtle.exportKey("jwk",pair.privateKey);
  if(base64url(publicKey,65)?.[0]!==4||!base64url(privateKey,32))throw Error("Pilot key refused");
  return Object.freeze({subject,publicKey,privateKey});
}

export function openPilotSubscription({sealed,endpointHash,sealKey,scope}){
  const key=base64url(sealKey,32);
  if(!key||typeof sealed!=="string"||sealed.length<60||sealed.length>4096||
    !/^[A-Za-z0-9_-]+$/u.test(sealed)||typeof endpointHash!=="string"||!hash.test(endpointHash))return null;
  try{
    const data=Buffer.from(sealed,"base64url");
    if(data.toString("base64url")!==sealed||data.length<=28)return null;
    const c=createDecipheriv("aes-256-gcm",key,data.subarray(0,12));
    c.setAAD(Buffer.from(JSON.stringify([scope.deployment,scope.ownerId,scope.depotId,scope.deviceId])));
    c.setAuthTag(data.subarray(12,28));
    const raw=Buffer.concat([c.update(data.subarray(28)),c.final()]);
    try{
      const msg=json(raw.toString("utf8"));
      if(!msg||Object.keys(msg).sort().join(",")!=="auth,endpoint,p256dh"||
        !endpoint(msg.endpoint)||digest(msg.endpoint)!==endpointHash||
        base64url(msg.p256dh,65)?.[0]!==4||!base64url(msg.auth,16))return null;
      return {endpoint:msg.endpoint,keys:{p256dh:msg.p256dh,auth:msg.auth}};
    }finally{raw.fill(0);}
  }catch{return null;}
  finally{key.fill(0);}
}

const fenceKeys=["workId","ownerId","depotId","deviceId","episodeId",
  "authorityRevision","consentRevision","bindingRevision"];
const matches=(a,b)=>a&&b&&fenceKeys.every(k=>a[k]===b[k]);

export function privateOneShotSender({sql,lease,scope,sealKey,vapid,reviewedContact,contactMode,createTransport,request,
  authorizeOne,clock=Date.now,nextId=randomUUID}){
  if(!scope||!fixture.test(scope.deployment??"")||!privateOrigin.test(scope.origin??"")||
    ![scope.pinId,scope.ownerId,scope.depotId,scope.deviceId].every(exactUuid)||
    !base64url(sealKey,32)||typeof reviewedContact!=="string"||reviewedContact!==vapid?.subject||
    !isPrivatePilotVapidSubject(reviewedContact,contactMode)||!base64url(vapid?.publicKey,65)||!base64url(vapid?.privateKey,32)||
    ![sql,createTransport,request,authorizeOne,clock,nextId].every(x=>typeof x==="function")||
    typeof lease?.admit!=="function")throw Error("Private pilot sender refused");
  scope=Object.freeze({...scope});
  vapid=Object.freeze({subject:vapid.subject,publicKey:vapid.publicKey,privateKey:vapid.privateKey});
  const pin=q(scope.pinId), owner=q(scope.ownerId), depot=q(scope.depotId), device=q(scope.deviceId);
  const live=()=>{
    const permit=lease.admit();
    return permit&&permit.origin===scope.origin&&Number.isSafeInteger(permit.cutoff)&&
      permit.cutoff>clock()&&permit.cutoff-clock()<=10*60_000?permit:null;
  };
  const pinScope="p.id="+pin+" and p.deployment="+q(scope.deployment)+" and p.origin="+q(scope.origin)+
    " and p.application_server_key="+q(vapid.publicKey)+" and p.enabled and p.expires_at>clock_timestamp()";
  const ownerScope="b.id="+depot+" and b.status='active' and b.legacy_singleton is null "+
    "and m.user_id="+owner+" and m.member_kind='owner' and m.status='active'";
  const consentScope="c.owner_id="+owner+" and c.depot_id="+depot+" and c.device_id="+device+
    " and c.enabled and c.proof_hash is not null and c.sealed_subscription is not null";
  let invoked=false;
  return async function sendOnce(){
    // The trusted operator caller supplies the release; enrollment and the browser never call this.
    if(invoked||!live())return held();
    invoked=true;
    const workId=nextId(), release=live();
    if(!exactUuid(workId)||!release)return held();
    try{if(await authorizeOne(Object.freeze({workId,origin:scope.origin,cutoff:release.cutoff}))!==true||
      live()?.cutoff!==release.cutoff)return held();}
    catch{return held();}
    const work=q(workId), deadline=q(new Date(release.cutoff).toISOString())+"::timestamptz";
    try{
      const armed=await sql("insert into "+table+"(pin_id,work_id,expires_at) "+
        "select p.id,"+work+",least(p.expires_at,"+deadline+") from "+schema+".preview_pin p "+
        "join "+schema+".device_consent c on c.pin_id=p.id "+
        "join private.businesses b on b.id=c.depot_id join private.business_memberships m on m.business_id=b.id "+
        "where "+pinScope+" and "+ownerScope+" and "+consentScope+" and "+deadline+">clock_timestamp() "+
        "on conflict (pin_id) do nothing returning work_id");
      if(armed!==workId)return held();
      let snapshot;
      const run=createTransport({enabled:true,contactMode,request,
        loadVapid:()=>vapid,
        async readPending(id){
          if(id!==workId||live()?.cutoff!==release.cutoff)return null;
          const raw=await sql("select jsonb_build_object('pinRevision',p.revision,'consentRevision',c.revision,"+
            "'sealed',c.sealed_subscription,'endpointHash',c.endpoint_hash)::text from "+table+" w "+
            "join "+schema+".preview_pin p on p.id=w.pin_id "+
            "join "+schema+".device_consent c on c.pin_id=p.id "+
            "join private.businesses b on b.id=c.depot_id join private.business_memberships m on m.business_id=b.id "+
            "where w.work_id="+work+" and w.consumed_at is null and w.expires_at>clock_timestamp() and "+
            pinScope+" and "+ownerScope+" and "+consentScope);
          if(typeof raw!=="string"||raw.length>4700||!raw)return null;
          const row=json(raw);
          if(!integer(row.pinRevision)||!integer(row.consentRevision))return null;
          const opened=openPilotSubscription({...row,scope,sealKey});
          if(!opened)return null;
          snapshot={fence:{workId,ownerId:scope.ownerId,depotId:scope.depotId,deviceId:scope.deviceId,episodeId:workId,
            authorityRevision:row.pinRevision,consentRevision:row.consentRevision,bindingRevision:row.consentRevision},
            endpointHash:row.endpointHash,sealed:row.sealed};
          return {...snapshot.fence,...opened};
        },
        async consumeIfCurrent(expected){
          if(!matches(expected,snapshot?.fence)||live()?.cutoff!==release.cutoff)return false;
          const f=snapshot.fence;
          // Depend on each materialized lock stage in the same order as enrollment writes.
          const consumed=await sql("with pin as materialized (select p.id,p.expires_at from "+schema+".preview_pin p where "+
            pinScope+" and p.revision="+f.authorityRevision+" for share of p), "+
            "member as materialized (select pin.id,pin.expires_at from pin cross join private.businesses b "+
            "join private.business_memberships m on m.business_id=b.id where "+ownerScope+" for share of m,b), "+
            "binding as materialized (select c.pin_id,member.expires_at from member join "+schema+".device_consent c "+
            "on c.pin_id=member.id where "+consentScope+" and c.revision="+f.consentRevision+
            " and c.endpoint_hash="+q(snapshot.endpointHash)+" and c.sealed_subscription="+q(snapshot.sealed)+" for update of c) "+
            "update "+table+" w set consumed_at=clock_timestamp() from binding "+
            "where w.pin_id=binding.pin_id and w.work_id="+work+" and w.consumed_at is null "+
            "and w.expires_at>clock_timestamp() and binding.expires_at>clock_timestamp() and "+
            deadline+">clock_timestamp() returning w.work_id");
          return consumed===workId&&live()?.cutoff===release.cutoff;
        },
      });
      const result=await run(workId);
      return ["held","accepted","endpoint-revoked","uncertain-consumed","uncertain-claim"].includes(result?.status)
        ? {status:result.status}:held();
    }catch{return held();}
  };
}
