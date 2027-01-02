import assert from "node:assert/strict";
import { test } from "node:test";
import { readMixedPreviousBalancePayment } from "./mixed-previous-balance-payment.ts";
const allocations=[
  {method:"cash",saleAmount:3500,oldDebtAmount:150},
  {method:"pos",saleAmount:1500,oldDebtAmount:150},
  {method:"transfer",saleAmount:2500,oldDebtAmount:0},
];
test("mixed previous balance freezes exact allocations independent of chip order",()=>{
  assert.deepEqual(readMixedPreviousBalancePayment([...allocations].reverse(),7500,300),{
    fullTenders:allocations,drinks:[{method:"cash",amount:3500},{method:"pos",amount:1500},{method:"transfer",amount:2500}],
    older:[{method:"cash",amount:150},{method:"pos",amount:150}],paymentMethod:"mixed",
  });
});
test("one or zero paid today never invents a split drink payment",()=>{
  for(const paid of [0,8000]){
    const facts=readMixedPreviousBalancePayment([
      {method:"cash",saleAmount:paid,oldDebtAmount:150},
      {method:"pos",saleAmount:0,oldDebtAmount:150},
    ],paid,300);
    assert.ok(facts);
    assert.equal(facts.paymentMethod,paid?"cash":"not_recorded");
    assert.equal(facts.drinks.length,paid?1:0);
  }
});
test("invalid and ambiguous money allocations stay rejected",()=>{
  for(const value of [
    allocations.slice(0,2),
    [allocations[0],{...allocations[1],method:"cash"},allocations[2]],
    [{...allocations[0],extra:true},allocations[1],allocations[2]],
    [{...allocations[0],oldDebtAmount:"150"},allocations[1],allocations[2]],
    [{...allocations[0],saleAmount:-3500},allocations[1],allocations[2]],
    [{...allocations[0],saleAmount:2147483647},allocations[1],allocations[2]],
  ]) assert.equal(readMixedPreviousBalancePayment(value,7500,300),null);
  const moved=readMixedPreviousBalancePayment([allocations[0],{...allocations[1],oldDebtAmount:0},
    {...allocations[2],oldDebtAmount:150}],7500,300);
  assert.ok(moved);
  assert.notDeepEqual(moved.older,readMixedPreviousBalancePayment(allocations,7500,300)?.older);
  assert.equal(readMixedPreviousBalancePayment(allocations,7800,0),null);
});
