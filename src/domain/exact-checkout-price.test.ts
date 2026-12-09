import assert from "node:assert/strict";
import test from "node:test";
import { quoteExactCheckoutLine, settleExactCheckoutQuote } from "./exact-checkout-price.ts";

const malta = { bottles_per_crate: 24, full_crate_price: 15000, half_crate_price: null, quarter_crate_price: null, bottle_price: 800 };
const one = { crates: 0, fraction: 0, bottles: 1 } as const;
const wholesale = (product: Parameters<typeof quoteExactCheckoutLine>[0], bottles: number) =>
  quoteExactCheckoutLine(product, { ...one, bottles }, "wholesale");

test("Malta charges ₦625 for an extra wholesale bottle and ₦800 at retail", () => {
  assert.equal(settleExactCheckoutQuote([wholesale(malta, 1)]).totalKobo, BigInt(62500));
  assert.equal(settleExactCheckoutQuote([quoteExactCheckoutLine(malta, one, "retail")]).totalKobo, BigInt(80000));
});

test("an eighth of a Malta crate is ₦1,875, with no ₦50 uplift", () => {
  const quote = quoteExactCheckoutLine(malta, { crates: 1, fraction: 0, eighths: 1, bottles: 0 }, "wholesale");
  assert.equal(settleExactCheckoutQuote([quote]).totalKobo, BigInt(1687500));
});

test("recurring bottle rates round once at the order total, not per drink or bottle", () => {
  const product = { ...malta, bottles_per_crate: 12, full_crate_price: 10300 };
  const quote = wholesale(product, 1);
  assert.deepEqual(quote, { numerator: BigInt(257500), denominator: BigInt(3) });
  assert.deepEqual(settleExactCheckoutQuote([quote, quote, quote]),
    { totalKobo: BigInt(257500), lineKobo: [BigInt(85834), BigInt(85833), BigInt(85833)] });
  assert.equal(settleExactCheckoutQuote([wholesale(product, 3)]).totalKobo, BigInt(257500));
});

test("a missing retail price does not prevent a correctly priced wholesale bottle", () => {
  const product = { ...malta, bottle_price: null };
  assert.equal(settleExactCheckoutQuote([wholesale(product, 1)]).totalKobo, BigInt(62500));
  assert.throws(() => quoteExactCheckoutLine(product, one, "retail"), /Retail bottle price/);
});

test("33 at ₦10,300 per crate is ₦12,875 for one and a quarter without a special quarter price", () => {
  const product = { ...malta, bottles_per_crate: 12, full_crate_price: 10300, bottle_price: 1100 };
  const line = quoteExactCheckoutLine(product, { crates: 1, fraction: 1, bottles: 0 }, "wholesale");
  assert.equal(settleExactCheckoutQuote([line]).totalKobo, BigInt(1287500));
  const override = quoteExactCheckoutLine({ ...product, quarter_crate_price: 2600 }, { crates: 1, fraction: 1, bottles: 0 }, "wholesale");
  assert.equal(settleExactCheckoutQuote([override]).totalKobo, BigInt(1290000));
});
