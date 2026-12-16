import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { randomBytes,randomUUID,webcrypto } from "node:crypto";
import { test } from "node:test";
import { PRIVATE_PILOT_MAIL_MODE,PRIVATE_PILOT_PROJECT_URL,PRIVATE_PILOT_URL_MODE,isPrivatePilotVapidSubject } from "./private-pilot-vapid-contact.mjs";
import { createPushTransport } from "./web-push-transport.mjs";
import { makePrivatePilotVapid } from "./private-launch/private-phone-one-shot-sender.mjs";

const fakeMail="mailto:fixture@example.test";
const fcm="https://fcm.googleapis.com/fcm/send/only_a_synthetic_provider_target";
const cryptoKeys=await makePrivatePilotVapid(PRIVATE_PILOT_PROJECT_URL,PRIVATE_PILOT_URL_MODE);
const ecdh=await webcrypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
const auth=randomBytes(16).toString("base64url");
const p256dh=Buffer.from(await webcrypto.subtle.exportKey("raw",ecdh.publicKey)).toString("base64url");
const workId=randomUUID();

function mock({enabled=true,contactMode=PRIVATE_PILOT_URL_MODE,endpoint=fcm,vapid=cryptoKeys}={}){
  const calls={reads:0,claims:0,requests:0,header:null};
  const sender=createPushTransport({enabled,contactMode,
    readPending:async(id)=>{
      calls.reads++;
      return {workId:id,ownerId:randomUUID(),depotId:randomUUID(),deviceId:randomUUID(),
        episodeId:randomUUID(),authorityRevision:1,consentRevision:1,bindingRevision:1,endpoint,keys:{auth,p256dh}};
    },
    loadVapid:()=>vapid,
    consumeIfCurrent:()=>{calls.claims++;return true;},
    request(options,respond){
      calls.requests++;
      assert.equal(options.hostname,"fcm.googleapis.com");
      assert.equal(options.path,new URL(fcm).pathname);
      const {headers}=options;
      calls.header=headers.authorization;
      const q=new EventEmitter();
      q.end=bytes=>{
        assert.ok(Buffer.isBuffer(bytes)&&bytes.length>0);
        const r=new EventEmitter();
        r.statusCode=201;
        r.destroy=()=>{};
        respond(r);
      };
      return q;
    },
  });
  return {run:()=>sender(workId),calls};
}

test("exact HTTPS subject is signed into real pinned Web Push VAPID bytes without affecting FCM audience",async()=>{
  const a=mock();
  assert.deepEqual(await a.run(),{status:"accepted"}); // synthetic response only
  assert.deepEqual([a.calls.reads,a.calls.claims,a.calls.requests],[1,1,1]);
  const parsed=/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/u.exec(a.calls.header);
  assert.ok(parsed);
  const [,h,p,sig,key]=parsed;
  const claims=JSON.parse(Buffer.from(p,"base64url"));
  assert.equal(claims.sub,PRIVATE_PILOT_PROJECT_URL);
  assert.equal(claims.aud,"https://fcm.googleapis.com");
  assert.equal(key,cryptoKeys.publicKey);
  const publicKey=await webcrypto.subtle.importKey("raw",Buffer.from(key,"base64url"),
    {name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
  assert.equal(await webcrypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},publicKey,
    Buffer.from(sig,"base64url"),Buffer.from(h+"."+p)),true);
});

test("both contact modes default off; aliases, other providers and implicit email fallback never claim/send",async()=>{
  const noMode=createPushTransport({enabled:true,readPending:()=>assert.fail("must not read")});
  assert.equal((await noMode(workId)).status,"disabled");
  assert.equal((await createPushTransport({contactMode:PRIVATE_PILOT_URL_MODE})(workId)).status,"disabled");
  for(const options of [{endpoint:PRIVATE_PILOT_PROJECT_URL},{contactMode:PRIVATE_PILOT_MAIL_MODE},
    {vapid:{...cryptoKeys,subject:PRIVATE_PILOT_PROJECT_URL+"?redirect=1"}},
    {vapid:{...cryptoKeys,subject:PRIVATE_PILOT_PROJECT_URL+"#contact"}},
    {vapid:{...cryptoKeys,subject:"https://user@github.com/NicoCipher/DepotFlow"}},
    {vapid:{...cryptoKeys,subject:fakeMail}},
  ]){
    const a=mock(options);
    assert.deepEqual(await a.run(),{status:"held"});
    assert.deepEqual([a.calls.claims,a.calls.requests],[0,0]);
  }
  assert.equal(isPrivatePilotVapidSubject(fakeMail,PRIVATE_PILOT_MAIL_MODE),true);
  assert.equal(isPrivatePilotVapidSubject(fakeMail,undefined),false);
  assert.equal(isPrivatePilotVapidSubject(PRIVATE_PILOT_PROJECT_URL,undefined),false);
});
