import assert from "node:assert/strict";
import test from "node:test";
import { confirmOptionalSaleDeposit, optionalSaleDepositOffer } from "./optional-sale-deposit.ts";
import { changeSaleCustomer, emptySaleDraft, readSaleDraft, saleSaveConfirmationKey } from "./sale-builder.ts";
import { prepareSharedDepotSale } from "./shared-depot-checkout.ts";
import type { EmptiesMatchResult } from "./sale-empties.ts";

const id=(n:number)=>`00000000-0000-4000-8000-00000000000${n}`;
const crate=id(4);
const empties:EmptiesMatchResult={decisions:[],swaps:[],unmatchedCrates:{},unmatchedBottles:{},
  hasShortage:true,lines:[{productId:id(5),crateTypeId:crate,bottleType:"Lager",
    cratesOut:1,bottlesOut:12,cratesSettled:1,bottlesSettled:10,cratesOwed:0,bottlesOwed:2}]};
const rates={revision:7,terms:{bottleAmount:100,crates:[
  {crateTypeId:crate,pockets:12,completeAmount:4500,crateOnlyAmount:1000},
]}};
const sample={enabled:true,businessId:id(1),draftId:id(2),customerId:id(3),
  businessDate:"2026-12-16",depositRequired:false,empties,rates};

test("an optional deposit is explicit and charges only the two missing bottles",()=>{
  const offer=optionalSaleDepositOffer(sample)!;
  assert.equal(offer.amount,200);
  assert.deepEqual(confirmOptionalSaleDeposit(offer,undefined),{status:"not-chosen"});
  assert.deepEqual(confirmOptionalSaleDeposit(offer,offer.selectionKey),{status:"optional",amount:200,revision:7});
});
test("walk-ins, disabled checkouts, all returned, and wrong empties cannot choose a deposit",()=>{
  for(const patch of [{enabled:false},{depositRequired:true},{customerId:"walk-in"},
    {empties:{...empties,hasShortage:false}},{rates:null},
    {empties:{...empties,unmatchedBottles:{Other:1}}}])
    assert.equal(optionalSaleDepositOffer({...sample,...patch}),null);
});
test("a different sale, date, owner scope, customer, price or shortage needs another choice",()=>{
  const {selectionKey}=optionalSaleDepositOffer(sample)!;
  for(const patch of [{businessId:id(7)},{draftId:id(7)},{customerId:id(7)},{businessDate:"2026-12-17"},
    {rates:{...rates,revision:8}},{empties:{...empties,lines:[{...empties.lines[0],bottlesOwed:3,bottlesSettled:9}]}}])
    assert.deepEqual(confirmOptionalSaleDeposit(optionalSaleDepositOffer({...sample,...patch}),selectionKey),{status:"recheck"});
  assert.deepEqual(confirmOptionalSaleDeposit(null,selectionKey),{status:"recheck"});
});

test("paused draft preserves only the chosen sale and cannot use the ordinary writer",()=>{
  const offer=optionalSaleDepositOffer(sample)!;
  const base={...emptySaleDraft,customerId:sample.customerId,step:"review" as const};
  const selected={...base,optionalDepositKey:offer.selectionKey};
  assert.equal(readSaleDraft(JSON.stringify(selected)).optionalDepositKey,offer.selectionKey);
  assert.notEqual(saleSaveConfirmationKey(base,0,0),saleSaveConfirmationKey(selected,0,0));
  assert.equal(changeSaleCustomer(selected,id(7)).optionalDepositKey,undefined);
  const damaged=readSaleDraft(JSON.stringify({...selected,optionalDepositKey:123}));
  assert.equal(damaged.optionalDepositKey,null);
  for(const draft of [selected,damaged])assert.throws(()=>prepareSharedDepotSale({
    businessId:sample.businessId,sessionOwnerId:id(6),
  },id(7),draft,{}),/one-off deposit is not confirmed/);
});

test("the choice to owe empties does not require or collect a deposit", async()=>{
  const {oweEmptiesForSaleOffer}=await import("./optional-sale-deposit.ts");
  const key=oweEmptiesForSaleOffer(sample);
  assert.ok(key);
  assert.notEqual(oweEmptiesForSaleOffer({...sample,customerId:id(7)}),key);
  assert.equal(oweEmptiesForSaleOffer({...sample,customerId:"walk-in"}),null);
  assert.equal(oweEmptiesForSaleOffer({...sample,empties:{...empties,hasShortage:false}}),null);
  assert.equal(oweEmptiesForSaleOffer({...sample,empties:{...empties,unmatchedBottles:{Other:1}}}),null);
});

test("one-off carrier deposit binds exact physical selection and permits carrier-only shortage",()=>{
 const selected=[{crateTypeId:crate,pocketCount:12,family:"NB",quantity:1,observedAvailable:4}];
 const carried=optionalSaleDepositOffer({...sample,carry:selected});
 assert.ok(carried);
 assert.equal(carried.amount,1200);
 assert.equal(confirmOptionalSaleDeposit(optionalSaleDepositOffer({...sample,carry:[{...selected[0],quantity:2}]}),carried.selectionKey).status,"recheck");
 const allReturned={...empties,hasShortage:false,lines:[{...empties.lines[0],bottlesSettled:12,bottlesOwed:0}]};
 assert.equal(optionalSaleDepositOffer({...sample,empties:allReturned,carry:selected})?.amount,1000);
});

test("new return-based optional deposit quotes bottles and crate separately and never reuses a prior complete-set key",()=>{
 const full={...empties,lines:[{...empties.lines[0],cratesSettled:0,cratesOwed:1,bottlesSettled:0,bottlesOwed:12}]};
 const old=optionalSaleDepositOffer({...sample,empties:full})!;
 const now=optionalSaleDepositOffer({...sample,empties:full,perPieceStandard:true})!;
 assert.equal(old.amount,4500);
 assert.equal(now.amount,2200);
 assert.notEqual(now.selectionKey,old.selectionKey);
 assert.equal(confirmOptionalSaleDeposit(now,old.selectionKey).status,"recheck");
 assert.equal(confirmOptionalSaleDeposit(old,now.selectionKey).status,"recheck");
 assert.deepEqual(confirmOptionalSaleDeposit(now,now.selectionKey),{status:"optional",amount:2200,revision:7});
 assert.equal(optionalSaleDepositOffer({...sample,empties:full,perPieceStandard:true,rates:{...rates,terms:{...rates.terms,bottleAmount:null}}}),null);
});
