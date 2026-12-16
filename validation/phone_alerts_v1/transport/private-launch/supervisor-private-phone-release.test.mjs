import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { createPrivateFcmRequest,isPilotPublicIPv4 } from "./private-phone-fcm-request.mjs";
import { openExplicitPrivateAlertGate,validatePrivateAlertPlan } from "./supervisor-private-phone-release.mjs";

const host="fcm.googleapis.com", fakeAddress="8.8.8.8";
const body=Buffer.alloc(12,3);
function opts(x={}){
  return {protocol:"https:",hostname:host,servername:host,port:443,method:"POST",path:"/fcm/send/only_a_test_fixture",
    agent:false,rejectUnauthorized:true,signal:new AbortController().signal,
    headers:{authorization:"vapid t=test.a.b, k=TestFixtureKey","content-encoding":"aes128gcm",
      "content-length":String(body.length),"content-type":"application/octet-stream",ttl:"60",urgency:"normal"},...x};
}
function invoke(request,o=opts(),bytes=body){
  return new Promise(resolve=>{
    const handle=request(o,(res)=>{res.destroy();resolve(res.statusCode);});
    handle.once("error",()=>resolve("held"));
    handle.end(bytes);
  });
}
function mocked({answers=[fakeAddress],start=true,canOpen=true,status=201,authorized=true,remote=fakeAddress}={}){
  let active=start, calls={dns:0,tls:0,destroy:0,route:[]};
  const lifetime=new AbortController();
  const request=createPrivateFcmRequest({lifetime:lifetime.signal,isStillAuthorized:()=>active,resolve:async h=>{
    calls.dns++;assert.equal(h,host);if(!canOpen)active=false;return answers;
  },https(o,done){
    calls.tls++;
    assert.equal(o.hostname,host);assert.equal(o.servername,host);assert.equal(o.agent,false);
    assert.equal(o.rejectUnauthorized,true);assert.equal(o.autoSelectFamily,false);
    o.lookup(host,{},(e,address,family)=>{assert.ifError(e);calls.route=[address,family];});
    o.lookup("unreviewed.test",{},e=>assert.ok(e));
    const h=new EventEmitter();
    h.destroy=()=>{calls.destroy++;};
    h.end=(bytes)=>{
      assert.deepEqual(bytes,body);
      queueMicrotask(()=>done({statusCode:status,socket:{authorized,remoteAddress:remote},destroy(){calls.destroy++;}}));
    };
    return h;
  }});
  return {request,calls,lifetime};
}
test("one pinned public IPv4 connection, exact TLS, no redirect or replay",async()=>{
  const a=mocked({status:302});
  assert.equal(await invoke(a.request),302);
  assert.equal(await invoke(a.request), "held");
  assert.equal(a.calls.dns,1);assert.equal(a.calls.tls,1);assert.deepEqual(a.calls.route,[fakeAddress,4]);
});
test("private and mixed DNS answers fail before connecting; unapproved destination cannot resolve",async()=>{
  for(const ip of ["127.0.0.1","10.0.0.1","100.64.0.1","169.254.169.254","172.31.0.1","192.0.2.7",
    "192.168.0.8","198.18.0.1","198.51.100.3","203.0.113.4","224.1.1.1","240.0.0.1","::1"])
    assert.equal(isPilotPublicIPv4(ip),false);
  for(const answers of [[],["127.0.0.1"],[fakeAddress,"169.254.169.254"],[fakeAddress,fakeAddress]]){
    const a=mocked({answers});assert.equal(await invoke(a.request),"held");assert.equal(a.calls.tls,0);
  }
  for(const changed of [{hostname:"other.invalid"},{agent:{}},{path:"/v1/projects/anything:send"},
      {path:"/fcm/send/only_a_test_fixture\n"},{rejectUnauthorized:false}]){
    const a=mocked();assert.equal(await invoke(a.request,opts(changed)),"held");
    assert.deepEqual([a.calls.dns,a.calls.tls],[0,0]);
  }
});
test("revocation between DNS and TLS, invalid certificate, peer mismatch and prior abort fail closed",async()=>{
  const a=mocked({canOpen:false});assert.equal(await invoke(a.request),"held");assert.equal(a.calls.tls,0);
  for(const change of [{authorized:false},{remote:"127.0.0.1"}]){
    const b=mocked(change);assert.equal(await invoke(b.request),"held");assert.equal(b.calls.tls,1);
  }
  const c=mocked();c.lifetime.abort();assert.equal(await invoke(c.request),"held");assert.equal(c.calls.tls,0);
});
const t=1_900_000_000_000, hostOrigin="https://fixture-3167.app.github.dev";
const exact={origin:hostOrigin,sha:"e".repeat(40),cutoff:t+90_000};
const plan={kind:"depotflow-private-android-send-plan-v1",...exact,approvedAt:t-1,
  reviewedContact:"mailto:project@confirmed-pilot.synthetictld",contactMode:"public-project-mail-v1",contactIsApprovedPublic:true,explicitOwnerPilotApproval:true,oneAndroid:true,noWalnik:true,noCost:true};
function gate(mod={},leaseChange){
  let reads=0, time=t, nowExact=exact;
  const a=openExplicitPrivateAlertGate({plan:validatePrivateAlertPlan(plan,exact,t),lease:{admit:()=>nowExact},
    privateDir:"/tmp/supervisor-fixture",clock:()=>time,random:()=>"c".repeat(48),readReceipt:async(path,options)=>{
      reads++;assert.equal(path,"/tmp/supervisor-fixture/one-alert-release.json");assert.deepEqual(options,{consume:true});
      if(leaseChange)nowExact=leaseChange;
      return {...a.review,confirmedAt:t-1,ownerAskedToSend:true,exactAndroidEnrolled:true,siteTabClosed:true,...mod};
    }});
  return {a,n:()=>reads,advance:(n)=>{time+=n;}};
}
test("approved project contact and exact private owner lease required",()=>{
  assert.equal(validatePrivateAlertPlan(plan,exact,t).reviewedContact,plan.reviewedContact);
  for(const modified of [{reviewedContact:"mailto:x@example.test"},{reviewedContact:"mailto:x@example.com"},
    {contactIsApprovedPublic:false},{origin:"https://live.example.com"},{noWalnik:false},{explicitOwnerPilotApproval:false},
    {approvedAt:t-60_001},{extra:true}]){
    assert.throws(()=>validatePrivateAlertPlan({...plan,...modified},exact,t),/refused/u);
  }
});
test("review alone is inert; explicit action consumes a fresh receipt only once and expires",async()=>{
  const {a,n,advance}=gate();assert.equal(n(),0);assert.equal(a.maySend(),false);
  assert.equal(await a.authorizeOne(exact),true);assert.equal(a.maySend(),true);assert.equal(n(),1);
  assert.equal(await a.authorizeOne(exact),false);assert.equal(n(),1);
  advance(60_000);assert.equal(a.maySend(),false);
});
test("wrong challenge, stale receipt, unclosed site, and lost lease all refuse",async()=>{
  for(const [modified,lease] of [[{challenge:"b".repeat(48)}],[{siteTabClosed:false}],
    [{confirmedAt:t-60_001}],[{}, {...exact,origin:"https://other-3167.app.github.dev"}]]){
    const {a,n}=gate(modified,lease);
    assert.equal(await a.authorizeOne(exact),false);assert.equal(await a.authorizeOne(exact),false);
    assert.equal(a.maySend(),false);assert.equal(n(),1);
  }
});

test("one exact public HTTPS contact requires matching mode plus explicit consent",()=>{
  const root="https://github.com/NicoCipher/DepotFlow";
  const candidate={...plan,reviewedContact:root,contactMode:"public-project-url-v1"};
  assert.equal(validatePrivateAlertPlan(candidate,exact,t).reviewedContact,root);
  for(const change of [{contactMode:undefined},{contactMode:"public-project-mail-v1"},
    {contactIsApprovedPublic:false},{explicitOwnerPilotApproval:false},{reviewedContact:root+"/"},
    {reviewedContact:root+"?redirect=1"},{reviewedContact:root+"#contact"},
    {reviewedContact:"https://user@github.com/NicoCipher/DepotFlow"},{reviewedContact:"https://github.com/Other/DepotFlow"},
    {reviewedContact:"https://github.com/NicoCipher/%44epotFlow"},{reviewedContact:"mailto:project@confirmed-pilot.synthetictld"}])
    assert.throws(()=>validatePrivateAlertPlan({...candidate,...change},exact,t),/refused/u);
});
