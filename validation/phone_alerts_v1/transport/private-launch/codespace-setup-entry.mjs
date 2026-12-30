// Staging-only entry point. The launcher owns the independent signed-scope
// record and starts a disposable local stack; never trust a request-side pin.
import { execFileSync } from "node:child_process";
import { constants, closeSync, fstatSync, linkSync, openSync, readSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { privateAppOrigin } from "./private-app-origin.mjs";
import { privateSetupPreflight } from "./codespace-preflight.mjs";
import { startTimedPrivateListener } from "./timed-private-listener.mjs";
import { createRehearsalSessionFactory } from "./rehearsal-supabase.mjs";

const [, ,mode,scopeFile,name,localStatusFile,loginFile]=process.argv;
const apiOrigin="http://127.0.0.1:54321";
const db="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const sh=(bin,args)=>execFileSync(bin,args,{encoding:"utf8",timeout:8_000,stdio:["ignore","pipe","ignore"]}).trim();

const ports=()=>sh("gh",["codespace","ports","--codespace",name,"--json","browseUrl,sourcePort,visibility"]);
const checkedOrigin=()=>{
  const p=scope();
  if(p.pin?.name!==name||p.pin?.kind!=="setup-only"||Date.now()>=p.pin.until)throw Error("No active approved setup scope");
  return privateAppOrigin(ports(),name,"running");
};
const flag=v=>v==="t"?"true":"false";
const sql=cmd=>sh("psql",[db,"-XAtq","-v","ON_ERROR_STOP=1","-c",cmd]);

class SetupFailure extends Error {
  constructor(phase,reason){
    super("Private setup failed");
    this.phase=phase;
    this.reason=reason;
  }
}
const checked=(phase,reason,fn)=>{
  try{return fn();}catch{throw new SetupFailure(phase,reason);}
};
const checkedAsync=async (phase,reason,fn)=>{
  try{return await fn();}catch{throw new SetupFailure(phase,reason);}
};

const MAX_RECORD_BYTES=16_384;
const readBounded=(fd)=>{
  const buffer=Buffer.alloc(MAX_RECORD_BYTES+1);
  let bytes=0;
  while(bytes<buffer.length){
    const n=checked("local_status","record_read_failed",()=>readSync(fd,buffer,bytes,buffer.length-bytes,null));
    if(n===0)break;
    bytes+=n;
  }
  if(bytes===0||bytes>MAX_RECORD_BYTES)throw new SetupFailure("local_status","record_size_invalid");
  return {bytes,text:buffer.subarray(0,bytes).toString("utf8")};
};
const privateRead=(path)=>{
  // Nonblocking open allows fstat to reject even a FIFO before any read.
  const fd=checked("local_status","record_open_failed",()=>openSync(path,
    constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK));
  try{
    const info=checked("local_status","record_read_failed",()=>fstatSync(fd));
    if(!info.isFile())throw new SetupFailure("local_status","record_type_invalid");
    if((info.mode&0o077)!==0||info.uid!==process.getuid())throw new SetupFailure("local_status","record_access_invalid");
    if(info.size===0||info.size>MAX_RECORD_BYTES)throw new SetupFailure("local_status","record_size_invalid");
    const result=readBounded(fd);
    if(result.bytes!==info.size)throw new SetupFailure("local_status","record_read_failed");
    return result.text;
  }finally{checked("local_status","record_read_failed",()=>closeSync(fd));}
};
const scope=()=>JSON.parse(privateRead(scopeFile));
const readStatus=envFile=>{
  const exact=(key,pattern)=>{
    const lines=envFile.split("\n").filter(v=>v.startsWith(key+"="));
    assert.equal(lines.length,1,"Local setup status incomplete");
    const value=lines[0].slice(key.length+1).replace(/^"([^"]*)"$/,"$1");
    assert.ok(pattern.test(value),"Local setup status violates scope");
    return value;
  };
  checked("local_status","api_origin_invalid",()=>
    assert.equal(exact("API_URL",/^http:\/\/127[.]0[.]0[.]1:54321$/),apiOrigin));
  checked("local_status","db_origin_invalid",()=>
    assert.equal(exact("DB_URL",/^postgresql:\/\/postgres:postgres@127[.]0[.]0[.]1:54322\/postgres$/),db));
  return checked("local_status","key_shape_invalid",()=>[
    exact("PUBLISHABLE_KEY",/^sb_publishable_[a-zA-Z0-9_-]{1,1024}$/),
    exact("SECRET_KEY",/^sb_secret_[a-zA-Z0-9_-]{1,1024}$/),
  ]);
};
const captureStatus=()=>{
  // Raw stdout stays in a bounded pipe. Never evaluate the CLI text or
  // persist unrelated credentials. Publish only the four verified fields.
  const [key,secret]=readStatus(readBounded(0).text);
  const body=Object.entries({API_URL:apiOrigin,DB_URL:db,PUBLISHABLE_KEY:key,SECRET_KEY:secret})
    .map(([field,value])=>field+'="'+value+'"').join("\n")+"\n";
  const pending=localStatusFile+".pending";
  checked("local_status","record_publish_failed",()=>{
    const fd=openSync(pending,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
    try{
      try{
        const info=fstatSync(fd);
        if(!info.isFile()||info.uid!==process.getuid()||(info.mode&0o777)!==0o600)throw Error("Unsafe status staging");
        writeFileSync(fd,body);
      }finally{closeSync(fd);}
      // Atomic and no replace: never read/write a pre-existing destination.
      linkSync(pending,localStatusFile);
    }finally{unlinkSync(pending);}
  });
};

async function main(){
  const p=checked("scope","receipt_invalid",()=>{
    assert.match(name??"",/^[a-z0-9-]+$/);
    return scope();
  });
  if(mode==="capture-status"){
    checked("scope","receipt_invalid",()=>{
      assert.equal(p.pin?.name,name);
      assert.equal(p.pin?.kind,"setup-only");
      assert.ok(Date.now()<p.pin.until);
    });
    captureStatus();
    return;
  }
  if(mode==="ports"){console.log(checkedOrigin());return;}
  if(mode==="verify"){
    const runtime={...p.runtime,name,repo:process.env.GITHUB_REPOSITORY,forwardingDomain:process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN};
    assert.equal(process.env.CODESPACES,"true");
    assert.equal(process.env.CODESPACE_NAME,name);
    const verified=privateSetupPreflight({pin:p.pin,github:p.github,billing:p.billing,runtime,phase:"running",portsJson:ports(),now:Date.now()});
    assert.ok(verified?.origin,"Private setup provenance or included quota not verified");
    console.log(p.pin.sha);
    return;
  }
  assert.equal(mode,"serve");
  const [sdk,{createClient}]=await checkedAsync("dependencies","sdk_import_failed",()=>
    Promise.all([import("@supabase/ssr"),import("@supabase/supabase-js")]));
  const origin=checked("origin","private_port_unverified",checkedOrigin);
  checked("origin","lease_too_short",()=>assert.ok(p.pin.until-Date.now()>=60_000));
  const [key,secret]=readStatus(privateRead(localStatusFile));
  const rootClient=checked("fixtures","local_client_unavailable",()=>
    createClient(apiOrigin,secret,{auth:{persistSession:false,autoRefreshToken:false}}));
  const [signup,selection]=checked("fixtures","gate_read_failed",()=>{
    const values=[sql("select enabled from private.business_auth_signup_gate where singleton"),
      sql("select enabled from private.business_selection_gate where singleton")];
    for(const value of values)assert.match(value,/^[tf]$/);
    return values;
  });
  const email="android-"+randomUUID()+"@example.test",password=randomBytes(24).toString("base64url")+"!1a";
  let ownerId;
  const depotId=randomUUID();
  try {
    try {
      checked("fixtures","signup_enable_failed",()=>sql("update private.business_auth_signup_gate set enabled=true where singleton"));
      await checkedAsync("fixtures","synthetic_owner_rejected",async ()=>{
        const result=await rootClient.auth.admin.createUser({email,password,email_confirm:true});
        assert.ok(!result.error && result.data.user?.id);
        ownerId=result.data.user.id;
        assert.match(ownerId,/^[0-9a-f-]{36}$/);
      });
    }finally{
      checked("fixtures","signup_restore_failed",()=>sql("update private.business_auth_signup_gate set enabled="+flag(signup)+" where singleton"));
    }
    checked("fixtures","synthetic_depot_rejected",()=>sql(
      "begin; insert into private.businesses(id,status) values ('"+depotId+"','active');"+
      " insert into private.business_memberships(business_id,user_id,member_kind,status) values ('"+
      depotId+"','"+ownerId+"','owner','active'); insert into public.business_profiles(business_id,name,address,phone) values ('"+
      depotId+"','Test depot','Disposable Android preview','08000000099'); update private.business_selection_gate set enabled=true where singleton; commit;"));
    const runtime={origin,apiOrigin,deploymentSha:p.pin.sha};
    const startedAt=Date.now();
    const loadPin=async()=>{
      const current=scope().pin;
      if(current.name!==name||current.kind!=="setup-only"||current.sha!==p.pin.sha||current.until!==p.pin.until)return null;
      return Object.freeze({purpose:"depotflow-android-setup-only",origin,apiOrigin,ownerId,depotId,sourceSha:p.pin.sha,issuedAt:startedAt,expiresAt:p.pin.until});
    };
    let lease={verifiedPrivateOrigin:checked("listener","lease_unverified",checkedOrigin),observedAt:Date.now()};
    const readVerifiedLease=async()=>lease;
    const timer=setInterval(()=>{
      try{lease={verifiedPrivateOrigin:checkedOrigin(),observedAt:Date.now()};}
      catch{lease=null;clearInterval(timer);}
    },4_000);
    let listener;
    try {
      listener=await checkedAsync("listener","start_failed",()=>startTimedPrivateListener({
        runtime,loadPin,readVerifiedLease,expiresAt:p.pin.until,
        createSession:createRehearsalSessionFactory({sdk,publishableKey:key,
          cookiePrefix:"__Host-df-preview-"+randomBytes(10).toString("hex")}),testEmail:email,
      }));
      process.once("SIGTERM",listener.stop); process.once("SIGINT",listener.stop);
      checked("listener","login_write_failed",()=>writeFileSync(loginFile,
        JSON.stringify({email,password,expiresAt:p.pin.until})+"\n",{flag:"wx",mode:0o600}));
      // A listening socket is not a signed Android verification receipt.
      console.log("SETUP_LISTENER_STARTED "+origin+"/sign-in");
      await checkedAsync("listener","close_failed",()=>listener.closed);
    }finally{
      clearInterval(timer);
      if(listener){
        try {
          // Login JSON can fail after the socket is bound. Close now, not
          // after the old lease expires, before restoring the fixture gate.
          await checkedAsync("listener","stop_failed",async ()=>{
            listener.stop();
            await listener.closed;
          });
        } finally {
          process.removeListener("SIGTERM",listener.stop); process.removeListener("SIGINT",listener.stop);
        }
      }
    }
  }finally{
    checked("fixtures","selection_restore_failed",()=>sql(
      "update private.business_selection_gate set enabled="+flag(selection)+" where singleton"));
  }
}
main().catch(error=>{
  if(mode==="serve"||mode==="capture-status"){
    const pair=error instanceof SetupFailure ? error : new SetupFailure("entry","unclassified");
    // Dedicated diagnostic FD supplied only by the exact-pinned shell.
    // Do not stringify, print or attach the caught exception.
    try{writeSync(4,pair.phase+" "+pair.reason+"\n");}catch{}
  }else{
    console.error("Private setup could not verify isolation or start safely.");
  }
  process.exitCode=1;
});
