import assert from "node:assert/strict";
import test from "node:test";
import { quoteExactCheckoutLine, settleExactCheckoutQuote } from "./exact-checkout-price.ts";

const malta = { bottles_per_crate: 24, full_crate_price: 15000, half_crate_price: null, quarter_crate_price: null, bottle_price: 800 };
const one = { crates: 0, fraction: 0, bottles: 1 } as const;
const wholesale = (product: Parameters<typeof quoteExactCheckoutLine>[0], bottles: number) =>
  quoteExactCheckoutLine(product, { ...one, bottles }, "wholesale");

test("Malta prices an extra wholesale bottle at ₦625 before final rounding and ₦800 at retail", () => {
  assert.equal(settleExactCheckoutQuote([wholesale(malta, 1)]).totalKobo, BigInt(63000));
  assert.equal(settleExactCheckoutQuote([quoteExactCheckoutLine(malta, one, "retail")]).totalKobo, BigInt(80000));
});

test("an eighth of a Malta crate is ₦1,875, with no ₦50 uplift", () => {
  const quote = quoteExactCheckoutLine(malta, { crates: 1, fraction: 0, eighths: 1, bottles: 0 }, "wholesale");
  assert.equal(settleExactCheckoutQuote([quote]).totalKobo, BigInt(1688000));
});

test("recurring bottle rates round once at the order total, not per drink or bottle", () => {
  const product = { ...malta, bottles_per_crate: 12, full_crate_price: 10300 };
  const quote = wholesale(product, 1);
  assert.deepEqual(quote, { numerator: BigInt(257500), denominator: BigInt(3) });
  assert.deepEqual(settleExactCheckoutQuote([quote, quote, quote]),
    { totalKobo: BigInt(258000), subtotalKobo: BigInt(257500), roundingKobo: BigInt(500), lineKobo: [BigInt(85834), BigInt(85833), BigInt(85833)] });
  assert.equal(settleExactCheckoutQuote([wholesale(product, 3)]).totalKobo, BigInt(258000));
});

test("a missing retail price does not prevent a correctly priced wholesale bottle", () => {
  const product = { ...malta, bottle_price: null };
  assert.equal(settleExactCheckoutQuote([wholesale(product, 1)]).totalKobo, BigInt(63000));
  assert.throws(() => quoteExactCheckoutLine(product, one, "retail"), /Retail bottle price/);
});

test("33 at ₦10,300 per crate is ₦12,875 for one and a quarter without a special quarter price", () => {
  const product = { ...malta, bottles_per_crate: 12, full_crate_price: 10300, bottle_price: 1100 };
  const line = quoteExactCheckoutLine(product, { crates: 1, fraction: 1, bottles: 0 }, "wholesale");
  assert.equal(settleExactCheckoutQuote([line]).totalKobo, BigInt(1288000));
  const override = quoteExactCheckoutLine({ ...product, quarter_crate_price: 2600 }, { crates: 1, fraction: 1, bottles: 0 }, "wholesale");
  assert.equal(settleExactCheckoutQuote([override]).totalKobo, BigInt(1290000));
});

test("always rounds the exact basket up to a multiple of ten", () => {
  // A positive price below ₦5 must still charge ₦10.
  const justBelow = settleExactCheckoutQuote([{numerator: BigInt(4999), denominator: BigInt(10)}]);
  assert.equal(justBelow.subtotalKobo, BigInt(500));
  assert.equal(justBelow.totalKobo, BigInt(1000));
  assert.equal(justBelow.roundingKobo, BigInt(500));
  const thatPreviouslyRoundedDown = settleExactCheckoutQuote([{numerator: BigInt(1373333), denominator: BigInt(1)}]);
  assert.equal(thatPreviouslyRoundedDown.totalKobo, BigInt(1374000));
  assert.equal(thatPreviouslyRoundedDown.roundingKobo, BigInt(667));
  const up = settleExactCheckoutQuote([{numerator: BigInt(3347500), denominator: BigInt(3)}]);
  assert.equal(up.totalKobo, BigInt(1116000));
  assert.equal(up.roundingKobo, BigInt(167));
  const at = settleExactCheckoutQuote([{numerator: BigInt(1000), denominator: BigInt(1)}]);
  assert.equal(at.totalKobo, BigInt(1000));
  const above = settleExactCheckoutQuote([{numerator: BigInt(10001), denominator: BigInt(10)}]);
  assert.equal(above.subtotalKobo, BigInt(1000));
  assert.equal(above.totalKobo, BigInt(2000));
  for (const quote of [justBelow, thatPreviouslyRoundedDown, up, at, above]) {
    assert.equal(quote.lineKobo.reduce((sum, item) => sum + item, BigInt(0)) + quote.roundingKobo, quote.totalKobo);
  }
});
