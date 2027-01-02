// Test-only preload for the disposable signed checkout. The real PostgREST
// response is held only for the exact Home totals read. Failure probes are
// restricted to the exact synthetic depot reads or the local membership RPC.
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const api="http://127.0.0.1:54321";
const depot="a7300000-0000-4000-9000-000000000001";
const control=process.env.DEPOTFLOW_HOME_TOTALS_BROWSER_CONTROL;
assert.equal(process.env.GITHUB_ACTIONS,"true");
assert.equal(process.env.RUNNER_ENVIRONMENT,"github-hosted");
assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
assert.equal(process.env.API_URL,api);
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,api);
assert.equal(process.env.DB_URL,"postgresql://postgres:postgres@127.0.0.1:54322/postgres");
assert.match(process.env.RUNNER_TEMP,/^\/home\/runner\/.+/);
assert.equal(control?.replace(/depotflow-home-[A-Za-z0-9]{6}$/,""),process.env.RUNNER_TEMP+"/");
const armed=join(control,"hold"), observed=join(control,"observed"), failed=join(control,"fail");
const failLowStock=join(control,"fail-low-stock"), observedLowStock=join(control,"observed-low-stock");
const holdLowStock=join(control,"hold-low-stock"), heldLowStock=join(control,"held-low-stock"), releasedLowStock=join(control,"released-low-stock");
const fetchActual=globalThis.fetch.bind(globalThis);
globalThis.fetch=async (input,init)=>{
  const failMembership=existsSync(join(control,"membership-down"));
  if(!failMembership&&!existsSync(armed)&&!existsSync(failed)&&!existsSync(failLowStock)&&!existsSync(holdLowStock))return fetchActual(input,init);
  const url=new URL(input instanceof Request?input.url:input);
  const method=init?.method??(input instanceof Request?input.method:"GET");
  if(method==="POST"&&url.origin===api&&url.pathname==="/rest/v1/rpc/list_my_businesses_for_setup"&&failMembership){
    writeFileSync(join(control,"membership-failed"),"blocked\n",{mode:0o600});
    return Response.json({code:"TEST_READ_UNAVAILABLE",message:"Disposable membership lookup outage"}, {status:503});
  }
  if((existsSync(failLowStock)||existsSync(holdLowStock)) && method==="GET" && url.origin===api && url.pathname==="/rest/v1/products" &&
    url.searchParams.get("select")==="id,business_id,is_active,bottles_returnable,bottles_per_crate,stock!stock_product_id_fkey(product_id,total_bottles)" &&
    url.searchParams.get("business_id")==="eq."+depot &&
    url.searchParams.get("is_active")==="eq.true" &&
    url.searchParams.get("bottles_returnable")==="eq.true" &&
    url.searchParams.get("limit")==="250"){
    const response=await fetchActual(input,init);
    assert.ok(response.ok,"The real synthetic low-stock response must be successful before fault injection");
    if(existsSync(holdLowStock)){
      writeFileSync(heldLowStock,"held\n",{mode:0o600});
      const until=Date.now()+20_000;
      while(existsSync(holdLowStock)&&Date.now()<until)await delay(25);
      writeFileSync(releasedLowStock,"released\n",{mode:0o600});
      return response;
    }
    writeFileSync(observedLowStock,"GET only\n",{mode:0o600});
    return new Response(JSON.stringify({message:"Synthetic low-stock response failure"}),{
      status:503,headers:{"content-type":"application/json"},
    });
  }
  if(method==="GET" && url.origin===api && url.pathname==="/rest/v1/sales" &&
    url.searchParams.get("select")==="business_id,total_amount,paid_amount" &&
    url.searchParams.get("business_id")==="eq."+depot &&
    url.searchParams.get("receipt_status")==="eq.valid" &&
    /^eq[.]\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("business_date")??"") &&
    url.searchParams.get("limit")==="1000"){
    const hold=existsSync(armed), fail=existsSync(failed);
    let target=input;
    if(fail){
      // Keep the actual auth, local database, depot/date/receipt filters
      // and GET method. PostgreSQL rejects this unused column; no writes.
      url.searchParams.set("select","depotflow_missing_home_totals_probe_column");
      target=input instanceof Request?new Request(url,input):url;
    }
    const response=await fetchActual(target,init);
    if(fail){
      assert.equal(response.status,400,"Expected a real local PostgREST read error");
      assert.equal((await response.clone().json()).code,"42703");
    }else if(hold){
      assert.ok(response.ok,"The real synthetic signed totals response must be successful");
    }
    if(hold){
      writeFileSync(observed,fail?"failed\n":"held\n",{mode:0o600});
      const until=Date.now()+20_000;
      while(existsSync(armed) && Date.now()<until)await delay(25);
    }
    return response;
  }
  return fetchActual(input,init);
};
