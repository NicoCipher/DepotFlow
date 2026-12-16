import assert from "node:assert/strict";
import test from "node:test";
import { signedSetupPreview } from "./signed-setup-preview.mjs";

const now = 1_800_000_000_000;
const runtime = { origin: "https://disposable-review-123-3167.app.github.dev",
  deploymentSha: "1".repeat(40), apiOrigin: "http://127.0.0.1:54321" };
const pin = { purpose: "depotflow-android-setup-only", sourceSha: runtime.deploymentSha,
  apiOrigin: runtime.apiOrigin, origin: runtime.origin, issuedAt: now - 1, expiresAt: now + 60_000,
  ownerId: "10000000-0000-4000-8000-000000000001", depotId: "10000000-0000-4000-8000-000000000002" };
const member = { business_id: pin.depotId, member_kind: "owner", business_status: "active" };
const client = { auth: { getUser: async () => ({data:{user:{id:pin.ownerId}}}) },
  rpc: async (name) => { assert.equal(name,"list_my_businesses_for_setup"); return {data:[member]}; } };
const invoke = (override={}) => signedSetupPreview({client,runtime,clock:()=>now,loadPin:async()=>pin,...override});

test("verified exact owner and one active synthetic depot only", async () => {
  assert.deepEqual(await invoke(), {title:"Phone alerts",depot:"Test depot",state:"setup-only"});
});
test("expired, wrong source, wrong host, missing or non-loopback pins do not read auth", async () => {
  const noIo = { auth:{ getUser: async () => assert.fail("should not read Auth") } };
  for (const scenario of [null,{...pin,expiresAt:now},{...pin,expiresAt:now+31*60_000},
    {...pin,origin:"https://wrong.app.github.dev"},{...pin,sourceSha:"2".repeat(40)},
    {...pin,purpose:"live"},{...pin,apiOrigin:"https://prod.supabase.co"}]) {
    assert.equal(await invoke({loadPin:async()=>scenario,client:noIo}), null);
  }
  assert.equal(await invoke({runtime:{...runtime,apiOrigin:"https://prod.supabase.co"},client:noIo}),null);
  assert.equal(await invoke({runtime:{...runtime,origin:undefined},loadPin:async()=>({...pin,origin:undefined}),client:noIo}),null);
});
test("unknown session, other owner, or auth failure cannot obtain membership lookup", async () => {
  for (const auth of [{data:{user:null}},{data:{user:{id:pin.depotId}}},{error:new Error("auth unavailable")}]) {
    assert.equal(await invoke({client:{auth:{getUser:async()=>auth},rpc:async()=>assert.fail("unexpected RPC")}}),null);
  }
});
test("membership must positively prove exactly one matching active owner", async () => {
  for (const data of [null,[],[member,member],[{...member,member_kind:"staff"}],
    [{...member,business_id:pin.ownerId}],[{...member,business_status:"setup"}]]) {
    assert.equal(await invoke({client:{...client,rpc:async()=>({data})}}),null);
  }
  assert.equal(await invoke({client:{...client,rpc:async()=>({data:[member],error:new Error("partial")})}}),null);
});
test("read-only proof is rechecked after a slow call or operator revocation", async () => {
  let time=now;
  assert.equal(await invoke({clock:()=>time,client:{...client,rpc:async()=>{time=pin.expiresAt;return {data:[member]};}}}),null);
  let reads=0;
  assert.equal(await invoke({loadPin:async()=>++reads===1?pin:null}),null);
});
