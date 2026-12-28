import assert from "node:assert/strict";
import test from "node:test";
import {readReceiptRounding} from "./receipt-rounding.ts";
const pricing={version:"exact-naira10-up-v3",subtotalKobo:"1115833",roundingKobo:"167"};

test("verified receipt exposes the saved adjustment without touching legacy data",()=>{
  assert.deepEqual(readReceiptRounding(pricing,[10000,1158.33],11160),{ adjustmentKobo: 167 });
  assert.deepEqual(readReceiptRounding({...pricing,subtotalKobo:"80000",roundingKobo:"0"},[800],800),{ adjustmentKobo: 0 });
  assert.deepEqual(readReceiptRounding({...pricing,subtotalKobo:"1000",roundingKobo:"1000"},[10],20),{ adjustmentKobo: 1000 });
  assert.equal(readReceiptRounding(undefined,[11158.33],11160),null);
});

test("a receipt mismatch cannot masquerade as rounding",()=>{
  assert.equal(readReceiptRounding(pricing,[11158.32],11160),null);
  assert.equal(readReceiptRounding(pricing,[11158.33],11170),null);
  assert.equal(readReceiptRounding({...pricing,roundingKobo:"-167"},[11158.33],11160),null);
  assert.equal(readReceiptRounding({...pricing,version:"unrecognized"},[11158.33],11160),null);
  assert.equal(readReceiptRounding({...pricing,subtotalKobo:"1000",roundingKobo:"2000"},[10],30),null);
});

test("per-line receipts must contain only charged multiples of ten and no basket adjustment", () => {
  const version = "exact-naira10-per-line-v4";
  assert.deepEqual(readReceiptRounding({version,subtotalKobo:"22000",roundingKobo:"0"},[110,110],220),
    { adjustmentKobo: 0 });
  assert.equal(readReceiptRounding({version,subtotalKobo:"22000",roundingKobo:"0"},[111,109],220),null);
  assert.equal(readReceiptRounding({version,subtotalKobo:"21000",roundingKobo:"1000"},[100,110],220),null);
});
