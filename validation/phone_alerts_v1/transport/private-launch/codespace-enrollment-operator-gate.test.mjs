import assert from "node:assert/strict";
import test from "node:test";
import { normalizeOperatorReceipt, compareObservedOperatorScope, createMonotonicEnrollmentLease,
  openReviewedOperatorEnrollmentGate } from "./codespace-enrollment-operator-gate.mjs";
const start=1_700_000_000_000;
const receipt={
  kind:"depotflow-one-device-enrollment-v1",repo:"NicoCipher/DepotFlow",creator:"NicoCipher",sha:"a".repeat(40),
  workspace:"private-phone-operator",workspaceId:123,creatorId:456,repositoryId:789,
  startedFromState:"Shutdown",cores:2,authorizedAt:start,cutoff:start+540_000,
  billing:{source:"authenticated-owner-billing-ui",product:"Codespaces",billableOwnerId:456,budgetCents:0,
    usageBlocked:true,noConcurrentWorkspace:true,storageHeadroomConfirmed:true,includedCoreMinutesRemaining:30,observedAt:start-1000},
  watchdog:{outsideWorkspace:true,workspaceId:123,cutoff:start+540_000,armedReceipt:"approved-stop-567",armedAt:start-500},
};
const actor={login:"NicoCipher",id:456};
const workspace={id:123,name:receipt.workspace,state:"Available",owner:actor,billable_owner:actor,
  repository:{full_name:"NicoCipher/DepotFlow",id:789},machine:{cpus:2}};
const origin="https://private-phone-operator-3167.app.github.dev";
const ports=JSON.stringify([{browseUrl:origin,sourcePort:3167,visibility:"private"}]);
const observation={user:actor,workspace,ports,worktree:{sha:receipt.sha,clean:true}};
const inputs=(part,patch)=>({...receipt,[part]:{...receipt[part],...patch}});

test("fresh owner UI observation and outside cutoff must match and reserve full no-charge scope",()=>{
  assert.equal(normalizeOperatorReceipt(receipt,start+100).workspaceId,123);
  for(const bad of [
    inputs("billing",{usageBlocked:false}),inputs("billing",{budgetCents:1}),inputs("billing",{includedCoreMinutesRemaining:1}),
    inputs("billing",{storageHeadroomConfirmed:false}),inputs("billing",{noConcurrentWorkspace:false}),
    inputs("billing",{observedAt:start-121000}),inputs("billing",{billableOwnerId:900}),
    inputs("watchdog",{outsideWorkspace:false}),inputs("watchdog",{cutoff:start+541000}),
    inputs("watchdog",{workspaceId:124}),{...receipt,startedFromState:"Available"},{...receipt,cutoff:start+610000},
  ])assert.equal(normalizeOperatorReceipt(bad,start+100),null);
  assert.equal(normalizeOperatorReceipt(receipt,start+120001),null);
});

test("new authenticated management observation must independently match exact owner, workspace, machine, repo and sole HTTPS forward",()=>{
  const pin=normalizeOperatorReceipt(receipt,start+100);
  assert.equal(compareObservedOperatorScope(pin,{...observation,now:start+110}).origin,origin);
  for(const bad of [
    {user:{...actor,id:0}},{workspace:{...workspace,billable_owner:{...actor,id:900}}},
    {workspace:{...workspace,id:999}},{workspace:{...workspace,state:"Shutdown"}},
    {workspace:{...workspace,machine:{cpus:4}}},{workspace:{...workspace,repository:{...workspace.repository,id:999}}},
    {worktree:{sha:"b".repeat(40),clean:true}},{worktree:{sha:receipt.sha,clean:false}},
    {ports:JSON.stringify([{browseUrl:origin,sourcePort:3167,visibility:"public"}])},
    {ports:JSON.stringify([{browseUrl:origin,sourcePort:3167,visibility:"private"},{browseUrl:origin,sourcePort:3000,visibility:"private"}])},
    {ports:JSON.stringify([{browseUrl:"http://private-phone-operator-3167.app.github.dev",sourcePort:3167,visibility:"private"}])},
  ])assert.equal(compareObservedOperatorScope(pin,{...observation,...bad,now:start+110}),null);
});

test("port loss or stale management sampling revokes exactly once, with no in-place reactivation",async()=>{
  const pin=normalizeOperatorReceipt(receipt,start+100);
  let clock=start+200, calls=0;
  const lease=createMonotonicEnrollmentLease(pin,{clock:()=>clock,revoke:()=>{calls++;}});
  lease.refresh(observation);assert.equal(lease.admit().origin,origin);
  lease.refresh({...observation,ports:"[]"});
  assert.equal(lease.admit(),null);
  assert.equal(lease.refresh(observation),null);
  await Promise.resolve();assert.equal(calls,1);
  const stale=createMonotonicEnrollmentLease(pin,{clock:()=>clock,revoke:()=>{calls++;}});
  stale.refresh(observation);
  clock+=12000;
  assert.equal(stale.admit(),null);assert.equal(stale.refresh(observation),null);
  await Promise.resolve();assert.equal(calls,2);
});

test("real operator entry refuses a missing/untrusted receipt before it can run any GitHub command",async()=>{
  await assert.rejects(openReviewedOperatorEnrollmentGate({receiptPath:"relative",cwd:"/",revoke:()=>{}}),
    /Invalid operator receipt/);
});

test("operator CLI authenticates before it creates any private local project",async()=>{
  const {spawnSync}=await import("node:child_process");
  const file=new URL("./codespace-enrollment-entry.mjs",import.meta.url);
  const {fileURLToPath}=await import("node:url");
  const missing=spawnSync(process.execPath,[fileURLToPath(file),"--prepare-private-phone-device","/nonexistent-depotflow-operator-receipt"],{
    timeout:4000,encoding:"utf8",env:{PATH:"/usr/bin:/bin"},stdio:["ignore","pipe","pipe"],
  });
  assert.equal(missing.status,1);
  assert.equal(missing.stdout,"");
  assert.equal(missing.stderr,"DEPOTFLOW_PRIVATE_ENROLLMENT_FAILED phase=admission\n");
});

test("operator program resolution is independent of mutable PATH, and rejects arbitrary commands",async()=>{
  const {exactOperatorProgram,exactOperatorBinary}=await import("./trusted-private-program.mjs");
  assert.throws(()=>exactOperatorProgram("sh"),/Unknown private operator executable/);
  assert.throws(()=>exactOperatorBinary("/tmp/not-a-reviewed-system-tool"));
  assert.match(exactOperatorProgram("git"),/^\/usr\/(?:local\/)?bin\/git$/);
});
