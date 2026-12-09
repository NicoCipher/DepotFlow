import assert from "node:assert/strict";
import test from "node:test";
import { quoteExactCheckoutLine, settleExactCheckoutQuote } from "./exact-checkout-price.ts";

const malta = { bottles_per_crate: 24, full_crate_price: 15000, half_crate_price: null, quarter_crate_price: null, bottle_price: 800 };
const one = { crates: 0, fraction: 0, bottles: 1 } as const;
const wholesale = (product: typeof malta, bottles: number) =>
  quoteExactCheckoutLine(product, { ...one, bottles }, "wholesale");

test("Malta charges ₦625 for an extra wholesale bottle and ₦800 at retail", () => {
  assert.equal(settleExactCheckoutQuote([wholesale(malta, 1)]).totalKobo, 62500n);
  assert.equal(settleExactCheckoutQuote([quoteExactCheckoutLine(malta, one, "retail")]).totalKobo, 80000n);
});

test("an eighth of a Malta crate is ₦1,875, with no ₦50 uplift", () => {
  const quote = quoteExactCheckoutLine(malta, { crates: 1, fraction: 0, eighths: 1, bottles: 0 }, "wholesale");
  assert.equal(settleExactCheckoutQuote([quote]).totalKobo, 1687500n);
});

test("recurring bottle rates round once at the order total, not per drink or bottle", () => {
  const product = { ...malta, bottles_per_crate: 12, full_crate_price: 10300 };
  const quote = wholesale(product, 1);
  assert.deepEqual(quote, { numerator: 257500n, denominator: 3n });
  assert.deepEqual(settleExactCheckoutQuote([quote, quote, quote]),
    { totalKobo: 257500n, lineKobo: [85834n, 85833n, 85833n] });
  assert.equal(settleExactCheckoutQuote([wholesale(product, 3)]).totalKobo, 257500n);
});

test("a missing retail price does not prevent a correctly priced wholesale bottle", () => {
  const product = { ...malta, bottle_price: null };
  assert.equal(settleExactCheckoutQuote([wholesale(product, 1)]).totalKobo, 62500n);
  assert.throws(() => quoteExactCheckoutLine(product, one, "retail"), /Retail bottle price/);
});
