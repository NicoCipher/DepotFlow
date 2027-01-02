import assert from "node:assert/strict";
import test from "node:test";
import { FIVE_NAIRA_PRICE_VERSION, reviewExactCheckout, settleExactCheckoutPayment } from "./exact-checkout-review.ts";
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
  assert.equal(q.totalKobo, "1374000");
  assert.equal(q.subtotalKobo, "1374000");
  assert.equal(q.roundingKobo, "0");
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
      {method: "transfer", saleKobo: "374000", priorDebtKobo: "0"},
    ],
  });
  assert.deepEqual(p, {salePaidKobo: "1374000", saleDueKobo: "0", priorDebtPaidKobo: "30025",
    moneyDueKobo: "0", collectKobo: "1424025"});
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

test("separate ₦101 retail lines cost ₦110 each, not a ₦210 basket", () => {
  const a = { ...product, bottle_price: 101 };
  const b = { ...a, id: "a7300000-0000-4000-9000-000000000052" };
  const selected = [a,b].map(({ id }) => ({
    productId: id, mode: "retail" as const, quantity: { crates: 0, fraction: 0 as const, bottles: 1 },
  }));
  const quote = reviewExactCheckout(selected, [a,b]);
  assert.equal(quote.priceVersion, "exact-naira10-per-line-v4");
  assert.equal(quote.totalKobo, "22000");
  assert.equal(quote.roundingKobo, "0");
  assert.deepEqual(quote.lines.map(line => line.lineKobo), ["11000", "11000"]);
  const sameLine = reviewExactCheckout([{ ...selected[0], quantity: { ...selected[0].quantity, bottles: 2 } }], [a,b]);
  assert.equal(sameLine.totalKobo, "21000");
});

test("seller can explicitly use a retail rate for the loose bottles on one wholesale crate line", () => {
  const p = { ...product, bottle_price: 1000 };
  const selected = { productId: p.id, mode:"wholesale" as const,
    quantity:{ crates:1, fraction:0 as const, bottles:2 } };
  const ordinary=reviewExactCheckout([selected],[p],FIVE_NAIRA_PRICE_VERSION);
  const mixed=reviewExactCheckout([{...selected,loosePriceMode:"retail"}],[p],FIVE_NAIRA_PRICE_VERSION);
  assert.equal(ordinary.totalKobo,"1202000");
  assert.equal(mixed.totalKobo,"1230000");
  assert.equal(mixed.lines.length,1);
  assert.equal(mixed.lines[0].totalBottles,14);
  assert.equal(mixed.lines[0].quantity.crates,1);
  assert.equal(mixed.lines[0].loosePriceMode,"retail");
  assert.equal("loosePriceMode" in ordinary.lines[0],false);
  assert.equal(reviewExactCheckout([{...selected,loosePriceMode:"retail"}],
    [{...p,full_crate_price:10301,bottle_price:1001}],FIVE_NAIRA_PRICE_VERSION).totalKobo,"1230500");
  assert.throws(()=>reviewExactCheckout([{...selected,loosePriceMode:"retail"}],
    [{...p,available:13}],FIVE_NAIRA_PRICE_VERSION),/stock/i);
  assert.throws(()=>reviewExactCheckout([{...selected,loosePriceMode:"retail"}],
    [{...p,bottle_price:null}],FIVE_NAIRA_PRICE_VERSION),/Retail bottle price/);
  assert.throws(()=>reviewExactCheckout([{...selected,loosePriceMode:"retail"}],[p]),/loose bottle prices/);
  assert.throws(()=>reviewExactCheckout([{...selected,loosePriceMode:"retail",quantity:{crates:0,fraction:1,bottles:2}}],[p],FIVE_NAIRA_PRICE_VERSION),/whole crates/);
});
