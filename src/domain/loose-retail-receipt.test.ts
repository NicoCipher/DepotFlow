import {test} from "node:test";
import assert from "node:assert/strict";
import {readLooseRetailReceipt,looseRetailReceiptLabel} from "./loose-retail-receipt.ts";
const line={total_bottles:14,whole_crates:1,bottles_per_crate:12,amount:12300};
const proof={crates:1,crateRate:10300,bottles:2,bottleRate:1000,rounding:0};
test("receipt displays frozen wholesale and retail rates, not current catalogue",()=>{
  assert.equal(looseRetailReceiptLabel(proof,line,n=>"₦"+n),"1 crate × ₦10300 wholesale · 2 bottles × ₦1000 retail");
  assert.equal(readLooseRetailReceipt(undefined,line),null);
  assert.throws(()=>readLooseRetailReceipt({...proof,bottleRate:999},line),/verify/);
  assert.throws(()=>readLooseRetailReceipt({...proof,bottles:1},line),/verify/);
  assert.throws(()=>readLooseRetailReceipt(null,line),/verify/);
});

test("saved request requires the exact frozen choice even if a different price would yield the same total",async()=>{
  const {expectedLooseRetailItems,matchesExpectedLooseRetailItems}=await import("./loose-retail-receipt.ts");
  const productId="a7300000-0000-4000-9000-000000000041",itemId="a7300000-0000-4000-9000-000000000099";
  const expected=expectedLooseRetailItems([{productId,priceMode:"wholesale",loosePriceMode:"retail",quantity:{crates:1,fraction:0,bottles:2},
    reviewExpected:{full:10300,bottle:1000,size:12,half:null,quarter:null,crate:"fixture",returnable:true,bottleType:"Goldberg",stock:24}}]);
  assert.ok(matchesExpectedLooseRetailItems([{itemId,productId,looseRetailPricing:proof}],expected));
  assert.equal(matchesExpectedLooseRetailItems(undefined,expected),false);
  assert.equal(matchesExpectedLooseRetailItems([{itemId,productId,looseRetailPricing:{...proof,crateRate:10500,bottleRate:900}}],expected),false);
  assert.equal(matchesExpectedLooseRetailItems([{itemId,productId,looseRetailPricing:proof}],[]),false);
  assert.ok(matchesExpectedLooseRetailItems(undefined,[]));
});
