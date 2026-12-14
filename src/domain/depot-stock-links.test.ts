import assert from "node:assert/strict";
import test from "node:test";
import { depotHomeActionTargets, depotStockLinks } from "./depot-stock-links.ts";

const base="/businesses/demo-depot";
test("the four Home tiles link to existing depot routes, not legacy or duplicate workflows", () => {
  const links=depotStockLinks(base);
  const targets=depotHomeActionTargets(base,{canReceive:true,canPay:true,canIntake:true,firstPriceCount:2});
  assert.deepEqual(Object.keys(targets),["receive","payment","count","empties"]);
  assert.deepEqual([targets.receive.href,targets.payment.href,targets.count.href,targets.empties.href],[
    links.purchase,links.recordPayment,links.pendingPrices,links.receiveEmpties,
  ]);
  assert.equal(targets.receive.title,"Purchase");
  assert.equal(targets.receive.icon,"purchase");
  assert.equal(targets.payment.href,base+"/customers?task=record-payment");
  assert.equal(links.customerAccounts,base+"/customers");
  assert.equal(targets.count.href,base+"/prices/manage?pending=1");
  assert.equal(targets.count.title,"Selling price");
  assert.equal(targets.empties.title,"Return empties");
  assert.equal(targets.empties.icon,"empties-return");
  assert.equal(targets.empties.href,base+"/customers?task=receive-empties");
});

test("unavailable writes remain disabled; the ordinary price list remains reachable", () => {
  const targets=depotHomeActionTargets(base,{canReceive:false,canPay:false,canIntake:false,firstPriceCount:0});
  for(const action of [targets.receive,targets.payment,targets.empties]) assert.ok("reason" in action && !("href" in action));
  assert.equal(targets.empties.title,"Return empties");
  assert.equal(targets.empties.icon,"empties-return");
  assert.deepEqual(targets.count,{href:base+"/prices/manage",title:"Selling price",icon:"tag",note:"Open the price list"});
});
