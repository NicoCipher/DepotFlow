import assert from "node:assert/strict";
import test from "node:test";
import { depotHomeStockActions, depotStockLinks } from "./depot-stock-links.ts";

test("Home points to the same purchase and empty-return workflows as Stock", () => {
  const base = "/businesses/demo-depot";
  const links = depotStockLinks(base);
  assert.deepEqual(links, {
    purchase: "/businesses/demo-depot/stock/receive",
    receiveEmpties: "/businesses/demo-depot/customers?task=receive-empties",
  });
  assert.deepEqual(depotHomeStockActions(base, {canReceive:true,canIntake:true}).map(a=>[a.title,a.href]), [
    ["Record purchase",links.purchase],["Record returned crates",links.receiveEmpties],
  ]);
});

test("only available stock actions appear, with no disabled placeholders or deposit-return substitution", () => {
  const base = "/businesses/demo-depot";
  assert.deepEqual(depotHomeStockActions(base,{canReceive:false,canIntake:false}),[]);
  assert.deepEqual(depotHomeStockActions(base,{canReceive:true,canIntake:false}).map(a=>a.id),["purchase"]);
  assert.deepEqual(depotHomeStockActions(base,{canReceive:false,canIntake:true}).map(a=>a.id),["empties"]);
});
