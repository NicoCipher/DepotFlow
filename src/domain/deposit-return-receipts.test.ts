import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDepositReturnReceipts } from "./deposit-return-receipts.ts";

const businessId="a7300000-0000-4000-9000-000000000001";
const customerId="a7300000-0000-4000-9000-000000000051";
const older="a7300000-0000-4000-9000-000000000061";
const newer="a7300000-0000-4000-9000-000000000062";
const row={saleId:older,saleDate:"2026-12-06",productId:"a7300000-0000-4000-9000-000000000041",productName:"Goldberg 60 cl",kind:"complete-set",unitAmount:3500,originalUnits:1,pockets:12,cratesStillOwed:0,bottlesStillOwed:4,creditEarned:0,payoutRecorded:0};
const fixture={businessId,customerId,customerName:"Test Customer",hasMore:false,items:[row,{...row,saleId:newer,unitAmount:4500,cratesStillOwed:1,bottlesStillOwed:12}]};
test("two receipts for the same drink remain separate",()=>{
  assert.deepEqual(parseDepositReturnReceipts(fixture,businessId,customerId)?.items.map(r=>[r.saleId,r.unitAmount,r.bottlesStillOwed]),
    [[older,3500,4],[newer,4500,12]]);
});
test("rejects wrong-customer data, duplicate rows and paid amounts above credit",()=>{
  assert.equal(parseDepositReturnReceipts(fixture,businessId,older),null);
  assert.equal(parseDepositReturnReceipts({...fixture,items:[row,row]},businessId,customerId),null);
  assert.equal(parseDepositReturnReceipts({...fixture,items:[{...row,payoutRecorded:1}]},businessId,customerId),null);
});
