import { test } from "node:test";
import assert from "node:assert/strict";
import { readPurchaseVisibleStock } from "./purchase-stock-rollout.ts";

test("old database falls back to active stock only", async () => {
  const attempts: boolean[] = [];
  const result = await readPurchaseVisibleStock(async include => {
    attempts.push(include);
    return include ? { data: null, error: {code:"42703",message:"column products.purchase_only does not exist"} } :
      {data:["active"],error:null};
  }, true);
  assert.deepEqual(attempts,[true,false]);
  assert.deepEqual(result,{data:["active"],error:null});
});

test("permissions or an unrelated missing column do not silently degrade stock", async () => {
  for (const error of [{code:"42501",message:"permission denied for purchase_only"},
    {code:"42703",message:"column products.business_id does not exist"}]) {
    const attempts: boolean[]=[];
    const result=await readPurchaseVisibleStock(async include => {attempts.push(include); return {data:null,error};},true);
    assert.deepEqual(attempts,[true]);
    assert.equal(result.error,error);
  }
});
