import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDepositReturnReceipts } from "./deposit-return-receipts.ts";
import { planReturnReceiptMatches, previewReturnPlan, receiptRowKey } from "./guided-deposit-return.ts";

const d="cec00000-0000-4000-8000-000000000011",c="cec00000-0000-4000-8000-000000000022";
const sale="cec00000-0000-4000-8000-000000000100", crate="cec00000-0000-4000-8000-000000000032";
const carrier={
  saleId:sale,saleDate:"2026-12-31",productId:null,productName:"Carry crate · NB · 20 pockets",
  origin:"carry-crate",componentKey:`carry:${crate}:bare-crate`,crateTypeId:crate,kind:"bare-crate",
  unitAmount:2500,customAmount:2693,originalUnits:1,pockets:20,cratesStillOwed:1,bottlesStillOwed:0,
  creditEarned:0,payoutRecorded:0,
};
const bottle={
  saleId:sale,saleDate:"2026-12-31",productId:"cec00000-0000-4000-8000-000000000041",productName:"Trophy",
  kind:"loose-bottle",unitAmount:500,customAmount:4308,originalUnits:8,pockets:12,
  cratesStillOwed:0,bottlesStillOwed:8,creditEarned:0,payoutRecorded:0,
};
const response=(items:unknown[])=>({businessId:d,customerId:c,customerName:"Fixture Buyer",hasMore:false,items});
test("carrier parsed as exact physical independent receipt and refund preview, not a fake product",()=>{
 const parsed=parseDepositReturnReceipts(response([carrier,bottle]),d,c);
 assert.ok(parsed);
 assert.equal(parsed.items[0].productId,null);
 assert.equal(receiptRowKey(parsed.items[0]),`${sale}:carry:${crate}:bare-crate`);
 const plans=planReturnReceiptMatches(parsed.items,{crates:1,bottles:0});
 assert.equal(plans.length,1);
 assert.equal(previewReturnPlan(plans[0])?.additionalCredit,2693);
 assert.equal(planReturnReceiptMatches(parsed.items,{crates:0,bottles:8}).length,1);
 assert.equal(planReturnReceiptMatches(parsed.items,{crates:1,bottles:8}).length,0,
  "A physical carry crate may not masquerade as the drink's crate");
});
test("carrier response rejects same product pretending to own carrier, mismatched key, bottles or duplicate",()=>{
 for(const bad of [
  {...carrier, productId:bottle.productId}, {...carrier, componentKey:`carry:${bottle.productId}:bare-crate`},
  {...carrier, bottlesStillOwed:1}, {...carrier, origin:undefined}, {...carrier, kind:"complete-set"},
 ]) assert.equal(parseDepositReturnReceipts(response([bad]),d,c),null);
 assert.equal(parseDepositReturnReceipts(response([carrier,carrier]),d,c),null);
});
