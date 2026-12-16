import assert from "node:assert/strict";
import test from "node:test";
import { recordedReturnReceiptCopy, type ActualReturn } from "./customer-return-intake.ts";

const bare:ActualReturn={complete:[],bare:[{crateId:"crate",quantity:4}],loose:[],credits:[]};
const allocation={crateId:"crate",expectedOwed:5,quantity:2};
const v2={version:2 as const,stockPosted:true};

test("saved crate-only return states what was posted and how much debt remains without contradicting it",()=>{
  assert.deepEqual(recordedReturnReceiptCopy({...v2,plan:bare,crateCredit:allocation}),{
    counted:"4 bare crates recorded.",balance:null,crateAllocation:"2 crates applied · 3 still owed.",
    stockAndMoney:"Returned empties added to stock. No money moved.",
  });
});

test("saved return with no balance applies no credit and implies no money or deposit action",()=>{
  assert.deepEqual(recordedReturnReceiptCopy({...v2,plan:{...bare,bare:[],complete:[{brewery:"NB",quantity:3}]}}),{
    counted:"3 complete sets recorded.",balance:"The customer’s balance did not change.",crateAllocation:null,
    stockAndMoney:"Returned empties added to stock. No money moved.",
  });
});

test("mixed saved bottle and crate credits each retain separate confirmations",()=>{
  const plan:ActualReturn={...bare,loose:[{bottleType:"Trophy",quantity:3}],credits:[
    {bottleType:"Trophy",quantity:1,expectedOwed:5,fromFullSets:0,brewery:"IB"},
  ]};
  assert.deepEqual(recordedReturnReceiptCopy({...v2,plan,crateCredit:{...allocation,quantity:1}}),{
    counted:"4 bare crates · 3 loose bottles recorded.",
    balance:"Matched bottles were deducted from what this customer owed.",
    crateAllocation:"1 crate applied · 4 still owed.",stockAndMoney:"Returned empties added to stock. No money moved.",
  });
});

test("legacy receipt-only and agreement confirmations keep their wording",()=>{
  assert.deepEqual(recordedReturnReceiptCopy({plan:bare,stockPosted:false}),{
    counted:null,balance:"The customer’s balance did not change.",crateAllocation:null,stockAndMoney:"No stock or money changed.",
  });
  const agreement={expected:{crates:[],bottles:[{name:"Trophy",quantity:1}]},reason:"Fixture agreement"};
  assert.equal(recordedReturnReceiptCopy({plan:bare,stockPosted:true,agreement}).balance,"The agreed empties balance was cleared.");
});
