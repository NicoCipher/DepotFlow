import assert from "node:assert/strict";
import test from "node:test";
import { reviewExactCheckout, settleExactCheckoutPayment } from "./exact-checkout-review.ts";
import type { SaleProduct } from "./sale-builder.ts";

const product: SaleProduct = {
  id: "a7300000-0000-4000-9000-000000000051", name: "33", size: "60 cl", image_url: null,
  bottles_per_crate: 12, full_crate_price: 10300, half_crate_price: null, quarter_crate_price: null,
  bottle_price: 1100, available: 48, crate_type_id: "a7300000-0000-4000-9000-000000000061",
  crate_type: {name: "NB", is_legacy: false, pocket_count: 12, empty_family: "nb"},
  bottles_returnable: true, bottle_type: "33",
};
const line = { productId: product.id, mode: "wholesale" as const, quantity: {crates: 1, fraction: 1 as const, bottles: 1} };

test("versioned review quotes scoped catalogue prices and preserves physical crates", () => {
  const q = reviewExactCheckout([line], [product]);
  assert.equal(q.totalKobo, "1373000");
  assert.equal(q.subtotalKobo, "1373333");
  assert.equal(q.roundingKobo, "-333");
  assert.equal(q.lines[0].totalBottles, 16);
  assert.equal(q.lines[0].quantity.crates, 1);
  assert.equal(q.lines[0].expected.bottle, 1100);
  assert.doesNotThrow(() => JSON.stringify(q));  // no bigint leaks into the RPC payload
  assert.throws(() => reviewExactCheckout([line], []), /from this depot/);
  assert.throws(() => reviewExactCheckout([line], [{...product, available: 15}]));
  assert.throws(() => reviewExactCheckout([line, line], [product]));
});

test("exact reviewed total ties to split payment, old debt, and deposit without mixing them", () => {
  const q = reviewExactCheckout([line], [product]);
  const p = settleExactCheckoutPayment({
    totalKobo: q.totalKobo, confirmedPriorDebtKobo: "30025", depositKobo: "20000", walkIn: false,
    tenders: [
      {method: "cash", saleKobo: "1000000", priorDebtKobo: "30025"},
      {method: "transfer", saleKobo: "373000", priorDebtKobo: "0"},
    ],
  });
  assert.deepEqual(p, {salePaidKobo: "1373000", saleDueKobo: "0", priorDebtPaidKobo: "30025",
    moneyDueKobo: "0", collectKobo: "1423025"});
});

test("exact walk-in charge rejects one-kobo shortfall, duplicate method and extra collections", () => {
  const common = {totalKobo: "85833", confirmedPriorDebtKobo: "0", depositKobo: "0", walkIn: true};
  const transfer = {method: "transfer" as const, saleKobo: "85833", priorDebtKobo: "0"};
  assert.equal(settleExactCheckoutPayment({...common, tenders:[transfer]}).collectKobo, "85833");
  assert.throws(() => settleExactCheckoutPayment({...common, tenders:[{...transfer, saleKobo: "85832"}]}), /walk-in/);
  assert.throws(() => settleExactCheckoutPayment({...common, tenders:[{...transfer, saleKobo: "85834"}]}), /Check what was paid/);
  assert.throws(() => settleExactCheckoutPayment({...common, depositKobo: "1", tenders:[transfer]}), /walk-in/);
  assert.throws(() => settleExactCheckoutPayment({...common, tenders:[transfer, transfer]}), /payment methods/);
});
