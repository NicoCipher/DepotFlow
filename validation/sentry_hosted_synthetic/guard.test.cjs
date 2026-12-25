const test=require("node:test"),assert=require("node:assert/strict");
const {dsnCoordinates,permittedPost}=require("./egress-policy.cjs");
const fixtureDsn="https://0123456789abcdef0123456789abcdef@o0.ingest.us.sentry.io/1";
const expected=dsnCoordinates(fixtureDsn,"1");
const good={protocol:"https:",method:"POST",hostname:expected.host,port:"",path:"/api/1/envelope/?sentry_key="+expected.key+"&sentry_version=7&sentry_client=sentry.javascript.node%2F11.29.0"};
test("only matching official HTTPS DSN and exact project envelope allowed",()=>{
  assert(permittedPost(good,expected));
  assert.throws(()=>dsnCoordinates(fixtureDsn,"2"));
  assert.throws(()=>dsnCoordinates("https://0123456789abcdef0123456789abcdef@example.invalid/1","1"));
  for(const options of [
    {...good,hostname:"example.invalid"},{...good,port:444},{...good,protocol:"http:"},
    {...good,method:"GET"},{...good,rejectUnauthorized:false},
    {...good,path:good.path.replace("/api/1/","/api/2/")},
    {...good,path:good.path+"&private=bad"},
    {...good,path:good.path.replace(expected.key,"wrong")},
    {...good,path:good.path+"&sentry_key=duplicate"},
  ])assert(!permittedPost(options,expected));
});
// Test actual guard wrapper with a fake HTTPS handler before requiring it.
test("actual preloader allows one synthetic POST, blocks retry and foreign DNS",()=>{
  const fs=require("node:fs"), os=require("node:os"), path=require("node:path"), https=require("node:https"), dns=require("node:dns"), {EventEmitter}=require("node:events");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"df-egress-test-"));
  const old=https.request;
  let fakeCalls=0;
  https.request=(_options,cb)=>{fakeCalls++;const req=new EventEmitter();cb({statusCode:200});return req;};
  Object.assign(process.env,{DEPOTFLOW_SENTRY_DSN:fixtureDsn,DF_EXPECTED_PROJECT:"1",DF_ATTEMPT_PROOF:path.join(dir,"marker.jsonl"),DF_POST_ONCE:path.join(dir,"once")});
  require("./event-egress.cjs");
  let observed=0;
  https.request(good,res=>{observed=res.statusCode});
  assert.equal(observed,200);assert.equal(fakeCalls,1);
  assert.throws(()=>https.request(good,()=>{}));
  assert.throws(()=>https.request({...good,hostname:"not-approved.invalid"},()=>{}));
  assert.throws(()=>dns.lookup("not-approved.invalid",()=>{}));
  assert.equal(fakeCalls,1);
  assert.equal(fs.readFileSync(process.env.DF_ATTEMPT_PROOF,"utf8").match(/ingest_post_attempt/g).length,1);
  https.request=old;
});
