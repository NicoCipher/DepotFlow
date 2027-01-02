import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EXACT_CHECKOUT_PRICE_VERSION, FIVE_NAIRA_PRICE_VERSION, LEGACY_BASKET_PRICE_VERSION,
  settleCheckoutQuoteForVersion, isExactCheckoutPriceVersion,
} from "./exact-checkout-review.ts";
import { readReceiptRounding } from "./receipt-rounding.ts";

const exact=(numerator:number,denominator=1)=>({numerator:BigInt(numerator),denominator:BigInt(denominator)});

test("round up once per drink line to ₦5, leaving exact multiples unchanged",()=>{
  const result=settleCheckoutQuoteForVersion([exact(10100),exact(10500),exact(10501),exact(30001,3)],FIVE_NAIRA_PRICE_VERSION);
  assert.deepEqual(result.lineKobo,[BigInt(10500),BigInt(10500),BigInt(11000),BigInt(10500)]);
  assert.equal(result.totalKobo,BigInt(42500));
  assert.equal(result.roundingKobo,BigInt(0));
});

test("two units on one line and two separate lines do not round the same way",()=>{
  assert.equal(settleCheckoutQuoteForVersion([exact(10100),exact(10100)],FIVE_NAIRA_PRICE_VERSION).totalKobo,BigInt(21000));
  assert.equal(settleCheckoutQuoteForVersion([exact(20200)],FIVE_NAIRA_PRICE_VERSION).totalKobo,BigInt(20500));
  assert.equal(settleCheckoutQuoteForVersion([exact(10100),exact(10100)],EXACT_CHECKOUT_PRICE_VERSION).totalKobo,BigInt(22000));
  assert.equal(settleCheckoutQuoteForVersion([exact(10400),exact(10400)],LEGACY_BASKET_PRICE_VERSION).totalKobo,BigInt(21000));
});

test("v5 receipt proof preserves the increment while old contracts still read",()=>{
  const proof={version:FIVE_NAIRA_PRICE_VERSION,subtotalKobo:"21500",roundingKobo:"0"};
  assert.deepEqual(readReceiptRounding(proof,[105,110],215),{adjustmentKobo:0});
  assert.equal(readReceiptRounding(proof,[104,111],215),null);
  assert.equal(readReceiptRounding({...proof,version:EXACT_CHECKOUT_PRICE_VERSION},[105,110],215),null);
  assert.equal(readReceiptRounding({...proof,roundingKobo:"500"},[105,110],220),null);
  assert.deepEqual(readReceiptRounding({version:EXACT_CHECKOUT_PRICE_VERSION,subtotalKobo:"22000",roundingKobo:"0"},[110,110],220),{adjustmentKobo:0});
  assert.equal(isExactCheckoutPriceVersion("unrecognized"),false);
});
