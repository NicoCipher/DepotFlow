import assert from "node:assert/strict";
import test from "node:test";
import { createRehearsalSessionFactory, localAuthorityRequest } from "./rehearsal-supabase.mjs";

const api="http://127.0.0.1:54321";
const key="sb_publishable_syntheticNotARealKey";
const prefix="__Host-df-preview-01234567890123456789";

test("authority SDK requests can only read current owner/membership and use synthetic password tokens",()=>{
  for(const [method,path] of [["GET","/auth/v1/user"],["POST","/auth/v1/token?grant_type=password"],
    ["POST","/auth/v1/token?grant_type=refresh_token"],["POST","/rest/v1/rpc/list_my_businesses_for_setup"]]) {
    assert.doesNotThrow(()=>localAuthorityRequest(api+path,{method}));
  }
  for(const [method,url] of [["GET","https://other.supabase.co/auth/v1/user"],["GET",api+"/auth/v1/admin/users"],
    ["POST",api+"/auth/v1/signup"],["POST",api+"/rest/v1/rpc/change_stock"],
    ["POST",api+"/auth/v1/token?grant_type=password&redirect=elsewhere"],
    ["GET","http://localhost:54321/auth/v1/user"],["GET",api+"/auth/v1/user#wrong"]]) {
    assert.throws(()=>localAuthorityRequest(url,{method}));
  }
});
test("cookie delivery exact-name-only and secure, isolated, time-bound and never sent to parent domain",()=>{
  let opts;
  const sdk={
    parseCookieHeader:()=>[{name:"prod-session",value:"reject"},{name:prefix+".0",value:"preview"}],
    serializeCookieHeader:(name,value,flags)=>JSON.stringify({name,value,flags}),
    createServerClient:(origin,publishable,options)=>{assert.equal(origin,api);assert.equal(publishable,key);opts=options;return {};},
  };
  const make=createRehearsalSessionFactory({sdk,publishableKey:key,cookiePrefix:prefix,cookieLifetime:90});
  const session=make({cookie:"placeholder"});
  assert.deepEqual(opts.cookies.getAll(),[{name:prefix+".0",value:"preview"}]);
  assert.throws(()=>opts.cookies.setAll([{name:"prod-session",value:"no"}]));
  opts.cookies.setAll([{name:prefix+".0",value:"",options:{maxAge:0}},
    {name:prefix,value:"new",options:{domain:".app.github.dev",secure:false,maxAge:86400}}]);
  const [cleared,saved]=session.commitCookies().map(JSON.parse);
  assert.equal(cleared.flags.maxAge,0);
  assert.deepEqual(saved.flags,{path:"/",secure:true,httpOnly:true,sameSite:"strict",maxAge:90});
  assert.deepEqual(session.commitCookies(),[]);
  assert.throws(()=>createRehearsalSessionFactory({sdk,publishableKey:"sb_secret_wrong",cookiePrefix:prefix}));
});
