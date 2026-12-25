const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {networkDiagnostic,safeDiagnostic}=require("./diagnostics.cjs");
const {verifiedCaBytes,pinCa}=require("./approved-ca.cjs");
const {createHash}=require("node:crypto"),{rootCertificates}=require("node:tls");
const canary="NEVER_SEND_SECRET_DSN_OR_CERT";
test("fixed error categories only, even nested TLS and unknown arbitrary error codes",()=>{
  const nested=new AggregateError([
    Object.assign(new Error(canary),{code:"UNABLE_TO_VERIFY_LEAF_SIGNATURE",cert:canary,url:canary}),
    Object.assign(new Error(canary),{code:"ENETUNREACH"}),
    Object.assign(new Error(canary),{code:canary}),
  ]);
  assert.deepEqual(networkDiagnostic(nested),[
    {category:"tls_trust",code:"UNABLE_TO_VERIFY_LEAF_SIGNATURE"},
    {category:"connect",code:"ENETUNREACH"},
  ]);
  assert.deepEqual(networkDiagnostic(Object.assign(new Error(canary),{code:canary})),[{category:"unknown",code:"OTHER"}]);
  assert.deepEqual(safeDiagnostic({category:canary,code:canary}),{category:"unknown",code:"OTHER"});
  assert.deepEqual(safeDiagnostic({code:canary}),{category:"unknown",code:"OTHER"});
  assert.deepEqual(safeDiagnostic({code:canary,category:undefined}),{category:"unknown",code:"OTHER"});
  assert.deepEqual(safeDiagnostic({}),{category:"unknown",code:"OTHER"});
  assert.deepEqual(safeDiagnostic({code:"EAI_AGAIN",category:"dns"}),{category:"dns",code:"EAI_AGAIN"});
  assert(!JSON.stringify(networkDiagnostic(nested)).includes(canary));
});
test("public test CA bundle is byte-pinned and rejects appended private material",()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"df-ca-test-"));
 try{
  const ca=Buffer.from(rootCertificates[0]+"\n"), file=path.join(dir,"test-public-ca.pem"),dst=path.join(dir,"pinned");
  fs.writeFileSync(file,ca);
  const hash=createHash("sha256").update(ca).digest("hex");
  assert.deepEqual(verifiedCaBytes(file,hash),ca);
  assert.equal(pinCa(file,hash,dst),dst);assert.deepEqual(fs.readFileSync(dst),ca);
  assert.throws(()=>pinCa(file,hash,dst));
  assert.throws(()=>verifiedCaBytes(file,"f".repeat(64)));
  const invalid=Buffer.concat([ca,Buffer.from("-----BEGIN PRIVATE KEY-----\nNOT_A_REAL_KEY\n-----END PRIVATE KEY-----\n")]);
  fs.writeFileSync(file,invalid);
  assert.throws(()=>verifiedCaBytes(file,createHash("sha256").update(invalid).digest("hex")));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test("actual guard receives a fake native TLS error; never retries or logs raw error content",()=>{
 const https=require("node:https"),{EventEmitter}=require("node:events"),dir=fs.mkdtempSync(path.join(os.tmpdir(),"df-network-fake-"));
 const dsn="https://0123456789abcdef0123456789abcdef@o0.ingest.us.sentry.io/1";
 const old=https.request;let fakeCalls=0,req;
 https.request=()=>{fakeCalls++;req=new EventEmitter();return req;};
 Object.assign(process.env,{DEPOTFLOW_SENTRY_DSN:dsn,DF_EXPECTED_PROJECT:"1",DF_ATTEMPT_PROOF:path.join(dir,"proof"),DF_POST_ONCE:path.join(dir,"once")});
 require("./event-egress.cjs");
 const options={protocol:"https:",method:"POST",hostname:"o0.ingest.us.sentry.io",port:"",path:"/api/1/envelope/?sentry_key=0123456789abcdef0123456789abcdef&sentry_version=7"};
 try{
  https.request(options,()=>{});
  req.emit("error",Object.assign(new Error(canary),{code:"UNABLE_TO_VERIFY_LEAF_SIGNATURE",cert:canary,url:canary}));
  assert.throws(()=>https.request(options,()=>{}));
  const raw=fs.readFileSync(process.env.DF_ATTEMPT_PROOF,"utf8");
  assert(!raw.includes(canary));assert(!raw.includes("o0.ingest"));assert(!raw.includes("0123456789"));
  const records=raw.trim().split("\n").map(JSON.parse);
  assert.equal(fakeCalls,1);
  assert.equal(records.filter(x=>x.kind==="ingest_post_attempt").length,1);
  assert.deepEqual(records.find(x=>x.kind==="ingest_outcome_uncertain").diagnostic,[{category:"tls_trust",code:"UNABLE_TO_VERIFY_LEAF_SIGNATURE"}]);
 }finally{https.request=old;fs.rmSync(dir,{recursive:true,force:true});}
});
