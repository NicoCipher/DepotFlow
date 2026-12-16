import assert from "node:assert/strict";
import test from "node:test";
import {privateSetupPreflight} from "./codespace-preflight.mjs";

const now=1_800_000_000_000;
const name="disposable-setup-abc";
const pin={kind:"setup-only",repo:"NicoCipher/DepotFlow",owner:"NicoCipher",sha:"1".repeat(40),name,until:now+30*60_000};
const github={name,owner:pin.owner,repo:pin.repo,visibility:"private",cores:2,state:"Shutdown",checkedAt:now};
const billing={owner:pin.owner,product:"Codespaces",overageBlocked:true,paidBudgetCents:0,
  includedCoreMinutesRemaining:60,includedStorageHeadroomConfirmed:true,checkedAt:now};
const runtime={name,repo:pin.repo,sha:pin.sha,setupOnlyIsolated:true,forwardingDomain:"app.github.dev",editorForwardingDisabled:true};
const origin="https://"+name+"-3167.app.github.dev";
const portsJson=JSON.stringify([{sourcePort:3167,visibility:"private",browseUrl:origin}]);
const assess=(override={})=>privateSetupPreflight({pin,github,billing,runtime,phase:"before",portsJson:"[]",now,...override});

test("reserves exact no-overage capacity before start and requires private port when running",()=>{
  assert.deepEqual(assess(),{origin:null,expiresAt:pin.until,sha:pin.sha});
  assert.equal(assess({phase:"running",github:{...github,state:"Available"},portsJson}).origin,origin);
});
test("holds stale billing, unsafe defaults, insufficient quota, or changed repo/host/commit",()=>{
  for(const patch of [{billing:{...billing,checkedAt:now-301_000}},
    {billing:{...billing,overageBlocked:false}}, {billing:{...billing,paidBudgetCents:25}},
    {billing:{...billing,includedCoreMinutesRemaining:59}}, {billing:{...billing,includedStorageHeadroomConfirmed:false}},
    {github:{...github,repo:"other/repo"}},{github:{...github,state:"Available"}},
    {github:{...github,owner:"other"}},{github:{...github,cores:4}},{github:{...github,visibility:"public"}},
    {runtime:{...runtime,sha:"2".repeat(40)}},{runtime:{...runtime,editorForwardingDisabled:false}},
    {runtime:{...runtime,forwardingDomain:"example.com"}},{pin:{...pin,until:now}},
    {pin:{...pin,until:now+31*60_000}},{pin:{...pin,kind:"send"}},{portsJson:"[{}]"}]){
      assert.equal(assess(patch),null);
  }
  assert.equal(assess({phase:"running",github:{...github,state:"Available"}}),null);
});
