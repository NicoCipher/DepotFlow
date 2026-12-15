import assert from "node:assert/strict";
import test from "node:test";
import {boundedLoginBody,privateLeaseValid} from "./timed-private-listener.mjs";

test("HTTP body validates actual streamed limits, not only claimed bytes",async()=>{
  const request=(chunks,length)=>({method:"POST", headers:{"content-length":length},
    async *[Symbol.asyncIterator](){for(const c of chunks)yield Buffer.from(c);}});
  assert.equal(await boundedLoginBody(request(["some=", "small-data"],undefined)),"some=small-data");
  await assert.rejects(()=>boundedLoginBody(request(["d".repeat(1000),"x".repeat(1049)],"16")));
  await assert.rejects(()=>boundedLoginBody(request(["small"],"2049")));
  assert.equal(await boundedLoginBody({method:"GET"}),undefined);
});

test("only fresh exact private lease permits listener or authority",()=>{
  const origin="https://depot-android-3167.app.github.dev";
  const args={now:100_000,observedAt:99_000,expiresAt:200_000,expectedOrigin:origin,verifiedPrivateOrigin:origin};
  assert.equal(privateLeaseValid(args),true);
  for (const overrides of [{expiresAt:100_000},{expiresAt:1_950_000},{observedAt:91_999},
    {observedAt:100_001},{verifiedPrivateOrigin:null},{verifiedPrivateOrigin:"https://other-3167.app.github.dev"},
    {expectedOrigin:"http://depot-android-3167.app.github.dev",verifiedPrivateOrigin:"http://depot-android-3167.app.github.dev"}]){
    assert.equal(privateLeaseValid({...args,...overrides}),false);
  }
});
