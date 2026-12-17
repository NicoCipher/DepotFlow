import assert from "node:assert/strict";
import test from "node:test";
import { reviewExactCheckout, reviewMixedRetailWholesaleCheckout, settleExactCheckoutPayment } from "./exact-checkout-review.ts";
import { prepareReviewedDepotSaleLines } from "./shared-depot-checkout.ts";
import { allReturnedConfirmationKey, matchMixedSaleEmpties, matchSaleEmpties } from "./sale-empties.ts";
import { emptySaleDraft, reviewedLine, type SaleCatalog, type SaleProduct } from "./sale-builder.ts";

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

test("mixed price quote keeps one bottle and one crate as two immutable price lines", () => {
  const retail = { ...line, mode: "retail" as const, quantity: { crates: 0, fraction: 0 as const, bottles: 1 } };
  const wholesale = { ...line, quantity: { crates: 1, fraction: 0 as const, bottles: 0 } };
  const stock = { ...product, available: 13 };
  const input = [retail, wholesale];
  assert.throws(() => reviewExactCheckout(input, [stock]), /Check the drinks/);
  const quote = reviewMixedRetailWholesaleCheckout(input, [stock]);
  assert.deepEqual(quote.lines.map(row => [row.mode, row.quantity.crates, row.totalBottles, row.lineKobo]), [
    ["retail", 0, 1, "110000"], ["wholesale", 1, 12, "1030000"],
  ]);
  assert.equal(quote.totalKobo, "1140000");
  const draft = input.map(({productId, mode, quantity}) =>
    reviewedLine({productId, priceMode: mode, quantity}, stock));
  const payload = prepareReviewedDepotSaleLines(draft, quote);
  assert.deepEqual(payload.map(row => [row.productId, row.mode, row.crates, row.bottles, row.quotedTotalKobo]), [
    [product.id, "retail", 0, 1, "1140000"], [product.id, "wholesale", 1, 0, "1140000"],
  ]);
  assert.throws(() => prepareReviewedDepotSaleLines([...draft].reverse(), quote), /Review/);
  assert.throws(() => prepareReviewedDepotSaleLines([
    {...draft[0], quantity: {...draft[0].quantity, bottles: 2}}, draft[1],
  ], quote), /Review/);
  const retry = reviewMixedRetailWholesaleCheckout(input, [stock]);
  assert.deepEqual(retry, quote); // deterministic quote, not writer retry proof
  assert.equal(reviewMixedRetailWholesaleCheckout([...input].reverse(), [stock]).totalKobo, quote.totalKobo);
  assert.throws(() => reviewMixedRetailWholesaleCheckout(input, [{ ...stock, available: 12 }]), /stock/i);
  assert.throws(() => reviewMixedRetailWholesaleCheckout([...input].reverse(), [{ ...stock, available: 12 }]), /stock/i);
  assert.throws(() => reviewMixedRetailWholesaleCheckout([retail, retail], [stock]), /Check the drinks/);
  assert.throws(() => reviewMixedRetailWholesaleCheckout(input, [{...stock, bottle_price: null}]), /price/i);
});

test("mixed lines do not reuse a product-level crate override or double-count empties", () => {
  const catalog: SaleCatalog = { products: [product], customers: [], swapRules: [], crateTypes: [
    { id: product.crate_type_id, name: "NB", pocket_count: 12, is_legacy: false },
  ] };
  const retail = reviewedLine({productId: product.id, priceMode: "retail",
    quantity: {crates: 0, fraction: 0, bottles: 1}}, product);
  const wholesale = reviewedLine({productId: product.id, priceMode: "wholesale",
    quantity: {crates: 1, fraction: 0, bottles: 0}}, product);
  const draft = {...emptySaleDraft, lines: [retail, wholesale],
    emptiesV2: {...emptySaleDraft.emptiesV2, cratesTaken: {[product.id]: "1"}}};
  assert.throws(() => matchSaleEmpties(draft, catalog), /crates taken/i);
  const all = matchMixedSaleEmpties(draft, catalog);
  assert.deepEqual(all.lines.map(row => [row.cratesOut, row.bottlesOut, row.cratesSettled, row.bottlesSettled]), [
    [0, 1, 0, 1], [1, 12, 1, 12],
  ]);
  assert.equal(all.hasShortage, false);
  const part = matchMixedSaleEmpties({...draft, emptiesV2: {
    ...draft.emptiesV2, mode: "actual", returnedCrates: {[product.crate_type_id]: "1"},
    returnedBottles: {"33": "12"},
  }}, catalog);
  assert.deepEqual(part.lines.map(row => [row.cratesOwed, row.bottlesOwed]), [[0, 1], [0, 0]]);
  assert.equal(part.hasShortage, true);
  assert.throws(() => matchMixedSaleEmpties({...draft, emptiesV2: {
    ...draft.emptiesV2, mode: "actual", decisions: [{
      productId: product.id, kind: "bottle", returnedType: "other", quantity: "1", decision: "hold",
    }],
  }}, catalog), /separate drink lines/);
});

test("mixed writer preview binds returns and reviewed price to the correct ordered RPC lines", async () => {
  const {previewMixedDepotWrite, previewMixedDepotSubmission} = await import("./mixed-depot-write-preview.ts");
  const catalog: SaleCatalog = {products: [product], customers: [], swapRules: [], crateTypes: [
    {id: product.crate_type_id, name: "NB", pocket_count: 12, is_legacy: false},
  ]};
  const draft = {...emptySaleDraft, step: "review" as const, lines: [
    reviewedLine({productId: product.id, priceMode: "retail", confirmedPriceMode: "retail", quantity:{crates:0,fraction:0,bottles:1}}, product),
    reviewedLine({productId: product.id, priceMode: "wholesale", confirmedPriceMode: "wholesale", quantity:{crates:1,fraction:0,bottles:0}}, product),
  ], emptiesV2: {...emptySaleDraft.emptiesV2, mode:"actual" as const,
    cratesTaken:{[product.id]:"1"}, returnedCrates:{[product.crate_type_id]:"1"}, returnedBottles:{"33":"12"}}};
  const out = previewMixedDepotWrite(draft, catalog);
  assert.deepEqual(out.lines.map(l => [l.productId, l.mode, l.cratesTaken, l.returnedCrates, l.returnedBottles]), [
    [product.id, "retail", 0, 0, 0], [product.id, "wholesale", 1, 1, 12],
  ]);
  assert.deepEqual(out.returnedCrates,[{crateTypeId:product.crate_type_id,quantity:1}]);
  assert.deepEqual(out.returnedBottles,[{bottleType:"33",quantity:12}]);
  assert.equal(out.quotedTotalKobo,"1140000");
  assert.deepEqual(previewMixedDepotWrite(draft, catalog), out);
  const quote = reviewMixedRetailWholesaleCheckout([
    {productId: product.id, mode:"retail", quantity:draft.lines[0].quantity},
    {productId: product.id, mode:"wholesale", quantity:draft.lines[1].quantity},
  ],catalog.products);
  const wire=prepareReviewedDepotSaleLines(draft.lines,quote);
  assert.deepEqual(previewMixedDepotSubmission(draft,wire,catalog),out);
  assert.throws(() => previewMixedDepotSubmission(draft,
    [{...wire[0],mode:undefined},wire[1]],catalog),/Review each drink/);
  assert.throws(() => previewMixedDepotSubmission(draft,
    [{...wire[0],quotedTotalKobo:"1130000"},wire[1]],catalog),/sale total changed/);
  assert.throws(() => previewMixedDepotSubmission(draft,
    [wire[0],{...wire[1],mode:"retail"}],catalog),/Check the drinks in this sale/);
  assert.throws(() => previewMixedDepotSubmission(draft,wire,
    {...catalog,products:[{...product,full_crate_price:12000}]}),/price or setup changed/);

  const inferredRetail = {...draft.lines[0], confirmedPriceMode: undefined};
  assert.throws(() => previewMixedDepotWrite({...draft,lines:[inferredRetail,draft.lines[1]]},catalog), /Confirm/);
  assert.throws(() => previewMixedDepotWrite(draft,{...catalog,products:[{...product, bottle_price:1200}]}), /changed/);
  assert.throws(() => previewMixedDepotWrite(draft,{...catalog,products:[{...product, available:12}]}), /stock/i);
});

test("mixed writer requires a current all-returned confirmation", async () => {
  const {previewMixedDepotWrite} = await import("./mixed-depot-write-preview.ts");
  const catalog: SaleCatalog = {products: [product],customers: [],swapRules: [],crateTypes: [
    {id:product.crate_type_id,name:"NB",pocket_count:12,is_legacy:false},
  ]};
  const draft = {...emptySaleDraft,step:"review" as const,lines:[
    reviewedLine({productId:product.id,priceMode:"retail",confirmedPriceMode:"retail",
      quantity:{crates:0,fraction:0,bottles:1}},product),
    reviewedLine({productId:product.id,priceMode:"wholesale",confirmedPriceMode:"wholesale",
      quantity:{crates:1,fraction:0,bottles:0}},product),
  ],emptiesV2:{...emptySaleDraft.emptiesV2,mode:"exact" as const,
    cratesTaken:{[product.id]:"1"},confirmedAllReturned:null}};
  assert.throws(() => previewMixedDepotWrite(draft,catalog), /Confirm the empty crates and empty bottles/);
  const confirmation=allReturnedConfirmationKey(draft,matchMixedSaleEmpties(draft,catalog));
  const confirmed={...draft,emptiesV2:{...draft.emptiesV2,confirmedAllReturned:confirmation}};
  assert.deepEqual(previewMixedDepotWrite(confirmed,catalog).lines.map(
    line=>[line.returnedCrates,line.returnedBottles]),[[0,1],[1,12]]);
  const edited={...confirmed,emptiesV2:{...confirmed.emptiesV2,cratesTaken:{[product.id]:"0"}}};
  assert.throws(() => previewMixedDepotWrite(edited,catalog), /Confirm the empty crates and empty bottles/);
});
