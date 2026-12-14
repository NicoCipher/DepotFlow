import assert from "node:assert/strict";
import test from "node:test";
import { depotHomeActionTargets, depotStockLinks } from "./depot-stock-links.ts";

const base="/businesses/demo-depot";
test("the four Home tiles link to existing depot routes, not legacy or duplicate workflows", () => {
  const links=depotStockLinks(base);
  const targets=depotHomeActionTargets(base,{canReceive:true,canPay:true,canIntake:true});
  assert.deepEqual(Object.keys(targets),["receive","payment","count","empties"]);
  assert.deepEqual([targets.receive.href,targets.payment.href,targets.count.href,targets.empties.href],[
    links.purchase,links.customerAccounts,links.drinkCounts,links.receiveEmpties,
  ]);
  assert.equal(targets.receive.title,"Purchase");
  assert.equal(targets.payment.href,base+"/customers");
  assert.equal(targets.count.href,base+"/stock#stock-drinks");
  assert.equal(targets.count.note,"Review saved counts in Stock");
  assert.equal(targets.empties.href,base+"/customers?task=receive-empties");
});

test("unavailable writes remain disabled; opening saved Stock counts stays read-only", () => {
  const targets=depotHomeActionTargets(base,{canReceive:false,canPay:false,canIntake:false});
  for(const action of [targets.receive,targets.payment,targets.empties]) assert.ok("reason" in action && !("href" in action));
  assert.deepEqual(targets.count,{href:base+"/stock#stock-drinks",note:"Review saved counts in Stock"});
});
