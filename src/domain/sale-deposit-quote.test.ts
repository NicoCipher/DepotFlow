import { test } from "node:test";
import assert from "node:assert/strict";
import { quoteSaleDeposit, type SaleDepositTerms } from "./sale-deposit-quote.ts";
import type { EmptiesLineResult, EmptiesMatchResult } from "./sale-empties.ts";

const terms: SaleDepositTerms = { bottleAmount:100, crates:[
  {crateTypeId:"NB-standard",pockets:12,completeAmount:2400,crateOnlyAmount:1000},
  {crateTypeId:"NB-distinct",pockets:12,completeAmount:3000,crateOnlyAmount:1400},
] };
const line = (data: Partial<EmptiesLineResult> = {}): EmptiesLineResult => ({
  productId:"drink-a",crateTypeId:"NB-standard",bottleType:"bottle-a",
  cratesOut:2,bottlesOut:24,cratesSettled:0,bottlesSettled:8,cratesOwed:2,bottlesOwed:16,...data,
});
const result = (...lines: EmptiesLineResult[]): EmptiesMatchResult => ({
  decisions:[],lines,swaps:[],unmatchedCrates:{},unmatchedBottles:{},
  hasShortage:lines.some(x=>x.cratesOwed || x.bottlesOwed),
});

test("quotes one full set, one bare crate and four bottles without double charging", () => {
  const q=quoteSaleDeposit(result(line()),terms);
  assert.equal(q.state,"ready");
  if (q.state !== "ready") return;
  assert.equal(q.amount,3800);
  assert.deepEqual(q.components.map(x=>[x.kind,x.quantity]),[
    ["complete-set",1],["bare-crate",1],["loose-bottle",4],
  ]);
});

test("does not build a full set across different drink lines, or deduce price by pocket count", () => {
  const q=quoteSaleDeposit(result(
    line({cratesOwed:1,bottlesOwed:0,cratesSettled:1,bottlesSettled:24}),
    line({productId:"drink-b",crateTypeId:"NB-distinct",bottleType:"bottle-b",cratesOwed:0,bottlesOwed:12,cratesSettled:2,bottlesSettled:12}),
  ),terms);
  assert.equal(q.state,"ready");
  if (q.state !== "ready") return;
  assert.equal(q.amount,2200);
  assert.equal(q.components.some(x=>x.kind==="complete-set"),false);
  assert.deepEqual(quoteSaleDeposit(result(line({crateTypeId:"unverified NB 12"})),terms),
    {state:"blocked",reason:"unknown-crate",productId:"drink-a"});
});

test("does not mistake a missing rate for a free deposit or guess unresolved returns", () => {
  assert.deepEqual(quoteSaleDeposit(result(line()),{...terms,bottleAmount:null}),
    {state:"blocked",reason:"price-missing",productId:"drink-a",kind:"loose-bottle"});
  assert.deepEqual(quoteSaleDeposit({...result(line()),unmatchedBottles:{"other-bottle":2}},terms),
    {state:"blocked",reason:"unresolved-returns"});
  assert.deepEqual(quoteSaleDeposit(result(line({cratesOwed:0,bottlesOwed:0,cratesSettled:2,bottlesSettled:24})),terms),
    {state:"ready",amount:0,components:[]});
});

test("fails closed on duplicate rate, impossible count or overflowing charge", () => {
  assert.deepEqual(quoteSaleDeposit(result(line()),{...terms,crates:[terms.crates[0],terms.crates[0]]}),
    {state:"blocked",reason:"invalid-terms"});
  assert.deepEqual(quoteSaleDeposit(result(line({bottlesOwed:25})),terms),
    {state:"blocked",reason:"invalid-quantity",productId:"drink-a"});
  assert.deepEqual(quoteSaleDeposit(result(line()),{...terms,bottleAmount:2_000_000_000}),
    {state:"blocked",reason:"amount-too-large",productId:"drink-a"});
});

test("Walnik fixed rates count the empty crate and every missing bottle once", () => {
  const fixed: SaleDepositTerms = {bottleAmount:500,crates:[
    {crateTypeId:"NB-standard",pockets:12,crateOnlyAmount:2500,completeAmount:8500},
    {crateTypeId:"NB-distinct",pockets:20,crateOnlyAmount:2500,completeAmount:12500},
  ]};
  const cases: [EmptiesLineResult,number][] = [
    [line({cratesOut:1,bottlesOut:12,cratesSettled:0,bottlesSettled:0,cratesOwed:1,bottlesOwed:12}),8500],
    [line({cratesOut:1,bottlesOut:8,cratesSettled:0,bottlesSettled:0,cratesOwed:1,bottlesOwed:8}),6500],
    [line({cratesOut:1,bottlesOut:8,cratesSettled:1,bottlesSettled:0,cratesOwed:0,bottlesOwed:8}),4000],
    [line({cratesOut:1,bottlesOut:8,cratesSettled:0,bottlesSettled:8,cratesOwed:1,bottlesOwed:0}),2500],
    [line({cratesOut:1,bottlesOut:8,cratesSettled:1,bottlesSettled:8,cratesOwed:0,bottlesOwed:0}),0],
    [line({crateTypeId:"NB-distinct",cratesOut:1,bottlesOut:20,cratesSettled:0,bottlesSettled:0,cratesOwed:1,bottlesOwed:20}),12500],
  ];
  for (const [shortage, expected] of cases) {
    const quote = quoteSaleDeposit(result(shortage),fixed);
    assert.equal(quote.state,"ready");
    if(quote.state==="ready") {
      assert.equal(quote.amount,expected);
      assert.equal(quote.components.reduce((sum,c)=>sum+c.quantity*c.unitAmount,0),expected);
    }
  }
});

test("a different depot may configure custom packaging rates without affecting Walnik", () => {
  const shortage=result(line({cratesOut:1,bottlesOut:8,cratesSettled:0,bottlesSettled:0,cratesOwed:1,bottlesOwed:8}));
  const walnik:SaleDepositTerms={bottleAmount:500,crates:[{crateTypeId:"NB-standard",pockets:12,crateOnlyAmount:2500,completeAmount:8500}]};
  const custom:SaleDepositTerms={bottleAmount:300,crates:[{crateTypeId:"NB-standard",pockets:12,crateOnlyAmount:1500,completeAmount:5100}]};
  assert.equal(quoteSaleDeposit(shortage,walnik).state,"ready");
  assert.deepEqual(quoteSaleDeposit(shortage,custom),{state:"ready",amount:3900,components:[
    {productId:"drink-a",kind:"bare-crate",quantity:1,unitAmount:1500,amount:1500},
    {productId:"drink-a",kind:"loose-bottle",quantity:8,unitAmount:300,amount:2400},
  ]});
  const original=quoteSaleDeposit(shortage,walnik);
  assert.equal(original.state==="ready"&&original.amount,6500);
});

test("the fixed refund agreement changes component representation, not Walnik's amount", () => {
  const fixed:SaleDepositTerms={bottleAmount:500,crates:[{crateTypeId:"NB-standard",pockets:12,crateOnlyAmount:2500,completeAmount:8500}]};
  const shortage=result(line({cratesOut:1,bottlesOut:12,cratesSettled:0,bottlesSettled:0,cratesOwed:1,bottlesOwed:12}));
  assert.deepEqual(quoteSaleDeposit(shortage,fixed,{pricing:"fixed",refundPolicy:"complete-set"}),quoteSaleDeposit(shortage,fixed));
  assert.deepEqual(quoteSaleDeposit(shortage,fixed,{pricing:"fixed",refundPolicy:"per-piece"}),{state:"ready",amount:8500,components:[
    {productId:"drink-a",kind:"bare-crate",quantity:1,unitAmount:2500,amount:2500},
    {productId:"drink-a",kind:"loose-bottle",quantity:12,unitAmount:500,amount:6000},
  ]});
});

test("a custom one-sale rates agreement can use either refund arrangement without mutating saved rates", () => {
  const fixed:SaleDepositTerms={bottleAmount:500,crates:[{crateTypeId:"NB-standard",pockets:12,crateOnlyAmount:2500,completeAmount:8500}]};
  const shortage=result(line({cratesOut:1,bottlesOut:12,cratesSettled:0,bottlesSettled:0,cratesOwed:1,bottlesOwed:12}));
  const customAmount=5100;
  assert.deepEqual(quoteSaleDeposit(shortage,fixed,{pricing:"custom",refundPolicy:"complete-set",customAmount}),{state:"ready",amount:5100,components:[
    {productId:"drink-a",kind:"complete-set",quantity:1,unitAmount:8500,amount:5100,customAmount:5100},
  ]});
  assert.deepEqual(quoteSaleDeposit(shortage,fixed,{pricing:"custom",refundPolicy:"per-piece",customAmount}),{state:"ready",amount:5100,components:[
    {productId:"drink-a",kind:"bare-crate",quantity:1,unitAmount:2500,amount:1500,customAmount:1500},
    {productId:"drink-a",kind:"loose-bottle",quantity:12,unitAmount:500,amount:3600,customAmount:3600},
  ]});
  const original=quoteSaleDeposit(shortage,fixed);
  assert.equal(original.state==="ready"&&original.amount,8500);
});

test("agreement rejects invalid price modes, invalid rates and unrecognized crate identities", () => {
  const fixed:SaleDepositTerms={bottleAmount:500,crates:[{crateTypeId:"NB-standard",pockets:12,crateOnlyAmount:2500,completeAmount:8500}]};
  const invalid = [
    {pricing:"custom",refundPolicy:"per-piece"},
    {pricing:"fixed",refundPolicy:"per-piece",customAmount:1500},
    {pricing:"custom",refundPolicy:"per-piece",customAmount:0},
    {pricing:"custom",refundPolicy:"per-piece",customAmount:300.5},
    {pricing:"custom",refundPolicy:"per-piece",customAmount:2147483648},
    {pricing:"unknown",refundPolicy:"per-piece"},
    {pricing:"fixed",refundPolicy:"unknown"},
    {pricing:"custom",refundPolicy:"per-piece",customRates:{bottleAmount:300,crateOnlyAmount:1500}},
  ];
  for(const agreement of invalid) assert.deepEqual(quoteSaleDeposit(result(line()),fixed,agreement as never),{state:"blocked",reason:"invalid-terms"});
  const custom={pricing:"custom",refundPolicy:"per-piece",customAmount:5000} as const;
  assert.deepEqual(quoteSaleDeposit(result(line({crateTypeId:"unverified"})),fixed,custom),{state:"blocked",reason:"unknown-crate",productId:"drink-a"});
});

test("an arbitrary custom total allocates exactly, independent of display order",()=>{
  const fixed:SaleDepositTerms={bottleAmount:500,crates:[{crateTypeId:"NB-standard",pockets:12,crateOnlyAmount:2500,completeAmount:8500}]};
  const shortage=result(line({cratesOut:1,bottlesOut:12,cratesSettled:0,bottlesSettled:0,cratesOwed:1,bottlesOwed:12}));
  const q=quoteSaleDeposit(shortage,fixed,{pricing:"custom",refundPolicy:"per-piece",customAmount:5000});
  assert.equal(q.state,"ready");
  if(q.state!=="ready") return;
  assert.equal(q.amount,5000);
  assert.deepEqual(q.components.map(c=>[c.kind,c.customAmount]),[["bare-crate",1470],["loose-bottle",3530]]);
  assert.equal(q.components.reduce((v,c)=>v+c.amount,0),5000);
  const pennies=quoteSaleDeposit(shortage,fixed,{pricing:"custom",refundPolicy:"per-piece",customAmount:1});
  assert.equal(pennies.state==="ready"&&pennies.components.reduce((sum,c)=>sum+c.amount,0),1);
});
