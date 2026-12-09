import assert from "node:assert/strict";
import test from "node:test";
import {readReceiptRounding} from "./receipt-rounding.ts";
const pricing={version:"exact-naira10-up-v3",subtotalKobo:"1115833",roundingKobo:"167"};

test("verified receipt exposes the saved adjustment without touching legacy data",()=>{
  assert.deepEqual(readReceiptRounding(pricing,[10000,1158.33],11160),{subtotal:"₦11,158.33",adjustment:"₦1.67"});
  assert.deepEqual(readReceiptRounding({...pricing,subtotalKobo:"80000",roundingKobo:"0"},[800],800),{subtotal:"₦800",adjustment:null});
  assert.deepEqual(readReceiptRounding({...pricing,subtotalKobo:"1000",roundingKobo:"1000"},[10],20),{subtotal:"₦10",adjustment:"₦10"});
  assert.equal(readReceiptRounding(undefined,[11158.33],11160),null);
});

test("a receipt mismatch cannot masquerade as rounding",()=>{
  assert.equal(readReceiptRounding(pricing,[11158.32],11160),null);
  assert.equal(readReceiptRounding(pricing,[11158.33],11170),null);
  assert.equal(readReceiptRounding({...pricing,roundingKobo:"-167"},[11158.33],11160),null);
  assert.equal(readReceiptRounding({...pricing,version:"unrecognized"},[11158.33],11160),null);
  assert.equal(readReceiptRounding({...pricing,subtotalKobo:"1000",roundingKobo:"2000"},[10],30),null);
});
