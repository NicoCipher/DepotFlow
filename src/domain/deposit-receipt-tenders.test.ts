import {test} from "node:test";
import assert from "node:assert/strict";
import {readDepositDrinkTenders,receiptItemsMatchTotal} from "./deposit-receipt-tenders.ts";

const saved=[["cash",7000],["transfer",5000],["pos",2500]].map(([method,amount])=>({method,amount,saleAmount:amount,oldDebtAmount:0}));
test("three original methods reconcile to drinks paid, excluding the deposit",()=>{
 assert.deepEqual(readDepositDrinkTenders(saved,14500), saved.map(({method,amount})=>({method,amount})));
 assert.equal(readDepositDrinkTenders(saved,18500),null);
 assert.equal(readDepositDrinkTenders(saved,14000),null);
});
test("malformed split, duplicate method or old debt do not pass as a deposit receipt",()=>{
 for(const bad of [[...saved,saved[0]], [saved[0],saved[0]], [{...saved[0],oldDebtAmount:1000,saleAmount:6000},...saved.slice(1)],
  [{...saved[0],method:"cheque"},...saved.slice(1)], [{...saved[0],amount:"7000"},...saved.slice(1)],[...saved.slice(1)]]) {
  assert.equal(readDepositDrinkTenders(bad,14500),null);
 }
 assert.equal(receiptItemsMatchTotal([8000,4500,2000],14500),true);
 assert.equal(receiptItemsMatchTotal([8000,4500,2000],18500),false);
 assert.equal(receiptItemsMatchTotal([8000,-4500,2000],5500),false);
});
