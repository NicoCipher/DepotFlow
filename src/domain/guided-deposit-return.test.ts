import assert from "node:assert/strict";
import { test } from "node:test";
import { fitReturnReceipts, planReturnReceiptMatches, previewDepositReturn, previewReturnPlan, readReturnCounts } from "./guided-deposit-return.ts";
import type { ReceiptRow } from "./deposit-return-receipts.ts";
const older: ReceiptRow={saleId:"older",saleDate:"2026-12-06",productId:"drink-a",productName:"Star Radler",kind:"complete-set",unitAmount:3500,originalUnits:1,pockets:20,cratesStillOwed:0,bottlesStillOwed:12,creditEarned:0,payoutRecorded:0};
const newer={...older,saleId:"newer",unitAmount:4500,cratesStillOwed:1,bottlesStillOwed:20};
test("a partial return still fits two distinct receipts and must not choose a rate",()=>{
  const input={crates:0,bottles:8};
  assert.deepEqual(fitReturnReceipts([older,newer],input).map(r=>r.saleId),["older","newer"]);
  assert.deepEqual(previewDepositReturn(older,input),{cratesStillOwed:0,bottlesStillOwed:4,additionalCredit:0});
  assert.deepEqual(previewDepositReturn(newer,input),{cratesStillOwed:1,bottlesStillOwed:12,additionalCredit:0});
});
test("final matching bottles release the original charge, not the newest rate",()=>{
  assert.deepEqual(previewDepositReturn(older,{crates:0,bottles:12}),
    {cratesStillOwed:0,bottlesStillOwed:0,additionalCredit:3500});
  assert.equal(previewDepositReturn(older,{crates:1,bottles:0}),null);
  assert.deepEqual(fitReturnReceipts([older,newer],{crates:1,bottles:8}).map(r=>r.saleId),["newer"]);
});
test("clearly reject invalid counts without treating them as zero",()=>{
  assert.deepEqual(readReturnCounts("","8"),{crates:0,bottles:8});
  assert.equal("error" in readReturnCounts("1","-8"),true);
  assert.equal("error" in readReturnCounts("1.5","8"),true);
  assert.equal("error" in readReturnCounts("","0"),true);
});

test("one visit can return a bare crate and loose bottles charged on the same sale",()=>{
  const bare:ReceiptRow={...older,kind:"bare-crate",unitAmount:1000,cratesStillOwed:1,bottlesStillOwed:0};
  const loose:ReceiptRow={...older,kind:"loose-bottle",unitAmount:100,originalUnits:8,cratesStillOwed:0,bottlesStillOwed:8};
  const input={crates:1,bottles:8};
  const matches=planReturnReceiptMatches([bare,loose],input);
  assert.equal(matches.length,1);
  assert.deepEqual(previewReturnPlan(matches[0]),{cratesStillOwed:0,bottlesStillOwed:0,additionalCredit:1800});
  assert.equal(planReturnReceiptMatches([bare,{...loose,saleId:"different"}],input).length,0);
  assert.equal(planReturnReceiptMatches([bare,{...loose,productId:"different"}],input).length,0);
});

test("custom total refunds cumulative exact shares, including the final naira",()=>{
 const bottles:ReceiptRow={...older,kind:"loose-bottle",unitAmount:500,customAmount:4001,originalUnits:20,cratesStillOwed:0,bottlesStillOwed:20};
 const a=previewDepositReturn(bottles,{crates:0,bottles:3});
 assert.equal(a?.additionalCredit,600);
 const b=previewDepositReturn({...bottles,bottlesStillOwed:17,creditEarned:600},{crates:0,bottles:17});
 assert.equal(b?.additionalCredit,3401);
 const tiny=previewDepositReturn({...bottles,customAmount:1},{crates:0,bottles:3});
 assert.equal(tiny?.additionalCredit,0);
 const last=previewDepositReturn({...bottles,customAmount:1,bottlesStillOwed:1},{crates:0,bottles:1});
 assert.equal(last?.additionalCredit,1);
});
