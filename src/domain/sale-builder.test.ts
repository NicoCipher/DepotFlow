import assert from "node:assert/strict";
import { test } from "node:test";
import {
  emptySaleDraft,
  matchesSaleCustomer,
  currentSaleFeedback,
  modeForSaleDrink,
  changeSaleCustomer,
  hasCustomerBoundSaleWork,
  saleSaveConfirmationKey,
  priceQuantity,
  putSaleLine,
  readSaleDraft,
  removeSaleLine,
  saleQuantityLabel,
  salePriceSnapshot,
  salePriceChangeMessage,
  saleTotal,
  reviewedLine,
  reviewedTotal,
  type SaleProduct,
} from "./sale-builder.ts";
const product: SaleProduct = {
  id: "one",
  name: "Drink",
  size: null,
  image_url: null,
  bottles_per_crate: 12,
  full_crate_price: 12000,
  half_crate_price: 6500,
  quarter_crate_price: 3500,
  bottle_price: 1500,
  available: 240,
  crate_type_id: "crate",
  crate_type: { name: "Exact crate", is_legacy: false, pocket_count: 12, empty_family: "Test" },
  bottles_returnable: true,
  bottle_type: "glass",
};
const q = (crates = 0, fraction: 0 | 1 | 2 | 3 = 0, bottles = 0) => ({
  crates,
  fraction,
  bottles,
});
test("review keeps the original payable total for an idempotent retry after stock changes", () => {
  const line = reviewedLine(
    { productId: product.id, quantity: q(1, 0, 0) },
    product,
  );
  assert.equal(reviewedTotal([line]), 12000);
  assert.throws(
    () => priceQuantity({ ...product, available: 0 }, line.quantity),
    /stock/i,
  );
  assert.equal(reviewedTotal([line]), 12000);
});
test("quarter, half and three-quarter use whole bottles and configured component prices", () => {
  assert.deepEqual(priceQuantity(product, q(0, 1)), {
    totalBottles: 3,
    lineTotal: 3500,
  });
  assert.deepEqual(priceQuantity(product, q(0, 2)), {
    totalBottles: 6,
    lineTotal: 6500,
  });
  assert.deepEqual(priceQuantity(product, q(0, 3)), {
    totalBottles: 9,
    lineTotal: 10000,
  });
  assert.deepEqual(priceQuantity(product, q(2, 3, 1)), {
    totalBottles: 34,
    lineTotal: 35500,
  });
  assert.deepEqual(
    priceQuantity({ ...product, bottles_per_crate: 20 }, q(1, 3)),
    { totalBottles: 35, lineTotal: 22000 },
  );
  assert.throws(
    () => priceQuantity({ ...product, bottles_per_crate: 13 }, q(0, 1)),
    /whole number of bottles/,
  );
});
test("exact bottles retain the explicit bottle price even when they make a crate", () => {
  assert.deepEqual(priceQuantity(product, q(0, 0, 12)), {
    totalBottles: 12,
    lineTotal: 18000,
  });
  assert.deepEqual(priceQuantity(product, q(13)), {
    totalBottles: 156,
    lineTotal: 156000,
  });
  assert.deepEqual(priceQuantity(product, q(2, 0, 5)), {
    totalBottles: 29,
    lineTotal: 31500,
  });
  assert.equal(saleQuantityLabel(q(1, 3, 2)), "1¾ crates + 2 bottles");
});
test("retail half a 12-bottle crate charges six bottle prices, not the wholesale half price", () => {
  assert.deepEqual(priceQuantity(product, q(0, 0, 6)), {
    totalBottles: 6,
    lineTotal: 9000,
  });
  assert.deepEqual(priceQuantity(product, q(0, 2)), {
    totalBottles: 6,
    lineTotal: 6500,
  });
});

test("retail quantity mode survives a parked draft and older drafts default to wholesale", () => {
  const raw = JSON.stringify({ ...emptySaleDraft, step: "quantity", sellingMode: "retail", crates: "0", bottles: "6" });
  const restored = readSaleDraft(raw);
  assert.equal(restored.sellingMode, "retail");
  assert.equal(restored.bottles, "6");
  assert.equal(readSaleDraft(JSON.stringify({ ...emptySaleDraft, sellingMode: undefined })).sellingMode, "wholesale");
  assert.equal(readSaleDraft(JSON.stringify({ ...emptySaleDraft, sellingMode: "invalid" })).sellingMode, "wholesale");
});

test("price change message shows the previous and current payable amount", () => {
  const line = putSaleLine(
    [],
    { productId: product.id, quantity: q(1) },
    product,
  )[0];
  assert.equal(
    salePriceChangeMessage(line, { ...product, full_crate_price: 13000 }),
    "Drink: Price for this quantity changed from ₦12,000 to ₦13,000.",
  );
  assert.equal(salePriceChangeMessage(line, product), null);
});

test("price change message handles multi-crate and partial quantities", () => {
  const line = putSaleLine(
    [],
    { productId: product.id, quantity: q(2, 1, 0) },
    product,
  )[0];
  const changed = {
    ...product,
    full_crate_price: 14000,
    half_crate_price: 7000,
    quarter_crate_price: 4000,
  };
  assert.equal(
    salePriceChangeMessage(line, changed),
    "Drink: Price for this quantity changed from ₦27,500 to ₦32,000.",
  );
});

test("partial crates derive from full price while explicit overrides win", () => {
  const derived = {
    ...product,
    full_crate_price: 14500,
    half_crate_price: null,
    quarter_crate_price: null,
  };
  assert.equal(priceQuantity(derived, q(0, 2)).lineTotal, 7250);
  assert.equal(priceQuantity(derived, q(0, 1)).lineTotal, 3650);
  assert.equal(priceQuantity(derived, q(0, 3)).lineTotal, 10900);
  assert.equal(
    priceQuantity({ ...derived, half_crate_price: 8000 }, q(0, 2)).lineTotal,
    8000,
  );
  assert.equal(
    priceQuantity({ ...derived, quarter_crate_price: 4000 }, q(0, 1))
      .lineTotal,
    4000,
  );
  assert.equal(
    priceQuantity({ ...derived, half_crate_price: 8000 }, q(0, 3))
      .lineTotal,
    11650,
  );
  assert.equal(
    priceQuantity({ ...derived, quarter_crate_price: 4000 }, q(0, 3))
      .lineTotal,
    11250,
  );
  const snapshot = salePriceSnapshot(derived, q(0, 2));
  assert.notEqual(
    snapshot,
    salePriceSnapshot({ ...derived, full_crate_price: 15000 }, q(0, 2)),
  );
  assert.notEqual(
    snapshot,
    salePriceSnapshot({ ...derived, half_crate_price: 8000 }, q(0, 2)),
  );
  assert.notEqual(
    snapshot,
    salePriceSnapshot({ ...derived, quarter_crate_price: 4000 }, q(0, 2)),
  );
});
test("loose bottles never derive from crate price and full crates are unchanged", () => {
  assert.throws(
    () => priceQuantity({ ...product, bottle_price: null }, q(0, 0, 1)),
    /Bottle price is not set/,
  );
  assert.equal(
    priceQuantity({ ...product, half_crate_price: 0 }, q(0, 2)).lineTotal,
    0,
  );
  assert.equal(
    priceQuantity({ ...product, bottle_price: null }, q(1)).lineTotal,
    12000,
  );
});
test("stock checks reject zero, negative, fractional input, missing stock and excess quantities", () => {
  assert.throws(() => priceQuantity(product, q()), /at least/);
  assert.throws(() => priceQuantity(product, q(-1)), /whole numbers/);
  assert.throws(() => priceQuantity(product, q(1.5)), /whole numbers/);
  assert.throws(() => priceQuantity(product, q(0, 0, 1.2)), /whole numbers/);
  assert.throws(
    () => priceQuantity({ ...product, available: null }, q(1)),
    /Stock has not been counted for this drink yet\./,
  );
  assert.throws(
    () => priceQuantity({ ...product, available: 0 }, q(1)),
    /Out of stock/,
  );
  assert.equal(
    priceQuantity({ ...product, available: 9 }, q(0, 3)).totalBottles,
    9,
  );
  assert.throws(
    () => priceQuantity({ ...product, available: 8 }, q(0, 3)),
    /Only 8 bottles available now\. Change the quantity\./,
  );
});
test("stock shortage says exactly what is available in crates and bottles", () => {
  assert.throws(
    () => priceQuantity({ ...product, available: 18 }, q(2)),
    /Only 1 crate \+ 6 bottles available now\. Change the quantity\./,
  );
  assert.throws(
    () => priceQuantity({ ...product, available: 0 }, q(1)),
    /Out of stock\. Change the quantity\./,
  );
});

test("multiple drinks, edit replacement, remove and total use each product's own prices and capacity", () => {
  const second = {
    ...product,
    id: "two",
    bottles_per_crate: 24,
    full_crate_price: 20000,
  };
  const first = putSaleLine(
    [],
    { productId: product.id, quantity: q(1) },
    product,
  );
  const two = putSaleLine(
    first,
    { productId: second.id, quantity: q(2) },
    second,
  );
  assert.equal(saleTotal(two, [product, second]), 52000);
  const edited = putSaleLine(
    two,
    { productId: product.id, quantity: q(0, 2) },
    product,
  );
  assert.equal(edited.length, 2);
  assert.equal(first[0].quantity.crates, 1);
  assert.equal(saleTotal(edited, [product, second]), 46500);
  assert.equal(
    saleTotal(removeSaleLine(edited, second.id), [product, second]),
    6500,
  );
  assert.throws(
    () => saleTotal(two, [{ ...product, available: 1 }, second]),
    /Only 1 bottle available now\. Change the quantity\./,
  );
  assert.throws(() => saleTotal([first[0], first[0]], [product]), /duplicate/);
  assert.throws(() => saleTotal(first, []), /no longer/);
});
test("session draft restores all steps and unfinished quantity text without trusting stored prices", () => {
  const draft = {
    ...emptySaleDraft,
    customerId: "customer",
    step: "quantity" as const,
    editingId: "one",
    crates: "13",
    fraction: 3 as const,
    bottles: "",
    lines: [{ productId: "one", quantity: q(1) }],
  };
  assert.deepEqual(readSaleDraft(JSON.stringify(draft)), draft);
  assert.equal(readSaleDraft("bad"), emptySaleDraft);
  assert.equal(
    readSaleDraft(
      JSON.stringify({
        ...draft,
        lines: [{ productId: "one", quantity: q(-1) }],
      }),
    ),
    emptySaleDraft,
  );
  assert.equal(
    saleTotal(readSaleDraft(JSON.stringify(draft)).lines, [
      { ...product, full_crate_price: 13000 },
    ]),
    13000,
  );
});
test("legacy partial-empty drafts return to empties instead of assuming everything came back", () => {
  const legacy = {
    ...emptySaleDraft,
    step: "review" as const,
    allEmpties: false,
    returns: { one: { crates: "0", bottles: "10" } },
  };
  delete (legacy as Partial<typeof legacy>).emptiesV2;
  const restored = readSaleDraft(JSON.stringify(legacy));
  assert.equal(restored.step, "empties");
  assert.equal(restored.emptiesV2.mode, "actual");
  assert.deepEqual(restored.emptiesV2.returnedCrates, {});
  assert.deepEqual(restored.emptiesV2.returnedBottles, {});
});

test("customer search matches names and Nigerian phone formatting", () => {
  const c = { id: "c", name: "Mama Ada", phone: "+2348012345678", empties_deposit_required: false };
  assert.equal(matchesSaleCustomer(c, "ada"), true);
  assert.equal(matchesSaleCustomer(c, "0801"), true);
  assert.equal(matchesSaleCustomer(c, "0801 234 5678"), true);
  assert.equal(matchesSaleCustomer(c, "elsewhere"), false);
});

 test("24-bottle quantities use full-crate proportions without requiring bottle prices", () => {
  const p = { ...product, bottles_per_crate: 24, full_crate_price: 24000, bottle_price: null };
  for (const eighths of [1,3,5,7] as const) {
    const quantity = { crates: 1, fraction: 0 as const, bottles: 0, eighths };
    assert.deepEqual(priceQuantity(p, quantity), { totalBottles: 24 + eighths * 3, lineTotal: 24000 + eighths * 3000 });
    assert.equal(reviewedTotal([reviewedLine({productId:p.id,quantity},p)]), 24000 + eighths * 3000);
  }
  assert.throws(()=>priceQuantity(product,{crates:0,fraction:0,bottles:0,eighths:1}), /24-bottle/);
  assert.equal(priceQuantity({...p,full_crate_price:10050},{crates:0,fraction:0,bottles:0,eighths:1}).lineTotal, 1300);
  assert.throws(()=>priceQuantity(p,{crates:0,fraction:1,bottles:0,eighths:1}), /valid/);
  assert.throws(()=>priceQuantity({...p,available:2},{crates:0,fraction:0,bottles:0,eighths:1}), /available/);
 });


test("small stout 3 through 21 bottles round once to the next 50 naira", () => {
  const p = {...product, bottles_per_crate:24, full_crate_price:15600, half_crate_price:null, quarter_crate_price:null, available:100};
  for (const [eighths, expected] of [[1,1950],[3,5850],[5,9750],[7,13650]] as const) {
    const quantity = {crates:0, fraction:0 as const, bottles:0, eighths};
    assert.equal(priceQuantity(p,quantity).lineTotal, expected);
    assert.equal(reviewedTotal([reviewedLine({productId:p.id,quantity},p)]),expected);
  }
  for (const full of [8100,8120,8180,8220]) {
    const quantity = {crates:0,fraction:1 as const,bottles:0};
    assert.equal(priceQuantity({...p,full_crate_price:full},quantity).lineTotal,Math.ceil(full/4/50)*50);
  }
  assert.equal(priceQuantity({...p,full_crate_price:10050},{crates:1,fraction:0,bottles:1,eighths:3}).lineTotal,10050+3800+product.bottle_price!);
  // Combine raw half and quarter shares before rounding.
  assert.equal(priceQuantity({...p,full_crate_price:10050,half_crate_price:null,quarter_crate_price:null},{crates:0,fraction:3,bottles:0}).lineTotal,7550);
});

test("legacy persisted drafts warn with their original unrounded payable total", () => {
  const current = { ...product, full_crate_price: 10100, half_crate_price: null, quarter_crate_price: null };
  const line = { productId: product.id, quantity: q(0, 1), priceSnapshot: JSON.stringify([10100, null, null, null]) };
  const restored = readSaleDraft(JSON.stringify({ ...emptySaleDraft, lines: [line] }));
  assert.equal(salePriceChangeMessage(restored.lines[0], current),
    "Drink: Price for this quantity changed from ₦2,525 to ₦2,550.");
  assert.equal(salePriceChangeMessage(line, { ...current, full_crate_price: 10200 }),
    "Drink: Price for this quantity changed from ₦2,525 to ₦2,550.");
  const updated = putSaleLine([], line, current)[0];
  assert.equal(salePriceChangeMessage(updated, current), null);
  assert.equal(salePriceChangeMessage(updated, { ...current, full_crate_price: 10400 }),
    "Drink: Price for this quantity changed from ₦2,550 to ₦2,600.");
});

test("legacy snapshots retain combined partial arithmetic without false warnings", () => {
  const current = { ...product, full_crate_price: 10100, half_crate_price: null, quarter_crate_price: null };
  const line = { productId: product.id, quantity: q(1, 3, 2), priceSnapshot: JSON.stringify([10100, null, null, product.bottle_price]) };
  const oldTotal = 10100 + 7575 + 2 * product.bottle_price!;
  const newTotal = 10100 + 7600 + 2 * product.bottle_price!;
  assert.equal(salePriceChangeMessage(line, current),
    `Drink: Price for this quantity changed from ₦${oldTotal.toLocaleString("en-NG")} to ₦${newTotal.toLocaleString("en-NG")}.`);
  assert.equal(salePriceChangeMessage({ ...line, quantity: q(1), priceSnapshot: JSON.stringify([10100, null, null, null]) }, current), null);
});

test("early sale preference applies to new drinks only and survives parked draft recovery", () => {
  const retailDraft = { ...emptySaleDraft, preferredSellingMode: "retail" as const };
  assert.equal(modeForSaleDrink(retailDraft, undefined), "retail");
  assert.equal(modeForSaleDrink(retailDraft, q(1)), "wholesale");
  assert.equal(modeForSaleDrink(retailDraft, q(0, 0, 6)), "retail");
  assert.equal(modeForSaleDrink({ ...retailDraft, preferredSellingMode: "wholesale" }, undefined), "wholesale");
  const resumed = readSaleDraft(JSON.stringify({ ...retailDraft, step: "drinks" }));
  assert.equal(resumed.preferredSellingMode, "retail");
  assert.equal(modeForSaleDrink(resumed, undefined), "retail");
  assert.equal(readSaleDraft(JSON.stringify({ ...retailDraft, preferredSellingMode: "invalid" })).preferredSellingMode, "wholesale");
  assert.equal(readSaleDraft(JSON.stringify({ ...emptySaleDraft, preferredSellingMode: undefined })).preferredSellingMode, "wholesale");
});

test("final-sale confirmation expires when any material record or checked balance changes", () => {
  const draft = { ...emptySaleDraft, customerId: "customer-a", step: "review" as const };
  const first = saleSaveConfirmationKey(draft, 4000, 8500);
  assert.equal(first, saleSaveConfirmationKey({ ...draft }, 4000, 8500));
  assert.notEqual(first, saleSaveConfirmationKey({ ...draft, paid: "1000" }, 4000, 8500));
  assert.notEqual(first, saleSaveConfirmationKey({ ...draft, oldDebtPaid: "100" }, 4000, 8500));
  assert.notEqual(first, saleSaveConfirmationKey({ ...draft, customerId: "customer-b" }, 4000, 8500));
  assert.notEqual(first, saleSaveConfirmationKey({ ...draft, paymentMethod: "cash" }, 4000, 8500));
  assert.notEqual(first, saleSaveConfirmationKey(draft, 3000, 8500));
  assert.notEqual(first, saleSaveConfirmationKey(draft, 4000, 8600));
  assert.notEqual(first, saleSaveConfirmationKey({ ...draft, emptiesV2: { ...draft.emptiesV2, mode: "actual" } }, 4000, 8500));
  assert.notEqual(first, saleSaveConfirmationKey({ ...draft, lines: [{ productId: "one", quantity: q(1) }] }, 4000, 8500));
});

test("changing customer preserves drinks but clears previous account's money and empty-return choices", () => {
  const draft = {
    ...emptySaleDraft,
    customerId: "customer-old",
    step: "payment" as const,
    paid: "1500",
    oldDebtPaid: "4000",
    paymentMethod: "transfer",
    lines: [{ productId: "one", quantity: q(1) }],
    preferredSellingMode: "retail" as const,
    emptiesV2: {
      ...emptySaleDraft.emptiesV2,
      mode: "actual" as const,
      confirmedAllReturned: "old-customer-key",
      decisions: [{ productId: "one", kind: "crate" as const, returnedType: "other", quantity: "1", decision: "hold" as const }],
      cratesTaken: { one: "1" }, returnedCrates: { other: "1" }, returnedBottles: { glass: "12" },
    },
  };
  const patch = changeSaleCustomer(draft, "customer-new");
  const changed = { ...draft, ...patch };
  assert.equal(changed.customerId, "customer-new");
  assert.equal(changed.step, "drinks");
  assert.deepEqual(changed.lines, draft.lines);
  assert.equal(changed.preferredSellingMode, "retail");
  assert.equal(changed.paid, "0");
  assert.equal(changed.oldDebtPaid, "0");
  assert.equal(changed.paymentMethod, "");
  assert.equal(changed.emptiesV2.mode, "exact");
  assert.equal(changed.emptiesV2.confirmedAllReturned, null);
  assert.deepEqual(changed.emptiesV2.decisions, []);
  assert.deepEqual(changed.emptiesV2.returnedCrates, {});
  assert.deepEqual(changed.emptiesV2.returnedBottles, {});
  assert.deepEqual(changed.emptiesV2.cratesTaken, {});
  assert.deepEqual(changeSaleCustomer(draft, "customer-old"), { customerId: "customer-old", step: "drinks" });
});

test("customer-change confirmation remains necessary after the final drink is removed", () => {
  assert.equal(hasCustomerBoundSaleWork({ ...emptySaleDraft }), false);
  assert.equal(hasCustomerBoundSaleWork({ ...emptySaleDraft, paid: "500" }), true);
  assert.equal(hasCustomerBoundSaleWork({ ...emptySaleDraft, oldDebtPaid: "500" }), true);
  assert.equal(hasCustomerBoundSaleWork({ ...emptySaleDraft, paymentMethod: "cash" }), true);
  assert.equal(hasCustomerBoundSaleWork({ ...emptySaleDraft, emptiesV2: {
    ...emptySaleDraft.emptiesV2, returnedBottles: { glass: "2" },
  } }), true);
  assert.equal(hasCustomerBoundSaleWork({ ...emptySaleDraft, emptiesV2: {
    ...emptySaleDraft.emptiesV2, confirmedAllReturned: "some-signed-key",
  } }), true);
  assert.equal(hasCustomerBoundSaleWork({ ...emptySaleDraft, lines: [{ productId: "one", quantity: q(1) }] }), true);
});

test("payment never says choose a customer when an actual customer is selected", () => {
  const warning = "Choose a customer first.";
  const selectedCustomerId = "90000000-0000-4000-8000-000000000001";
  assert.equal(currentSaleFeedback(warning, selectedCustomerId), "");
  assert.equal(currentSaleFeedback(warning, null), warning);
  assert.equal(currentSaleFeedback(warning, ""), warning);
  // This must not hide real payment errors or errors unrelated to selection.
  assert.equal(currentSaleFeedback("Could not verify the customer's current balance. Try again.", selectedCustomerId),
    "Could not verify the customer's current balance. Try again.");
  assert.equal(currentSaleFeedback("Sign in again to check the customer's balance.", selectedCustomerId),
    "Sign in again to check the customer's balance.");
});

test("split tender amounts invalidate a previously confirmed Review", () => {
  const base = { ...emptySaleDraft, paymentMode: "split" as const,
    paymentMethod: "mixed", paid: "1700", splitCash: "700", splitTransfer: "1000" };
  const key = saleSaveConfirmationKey(base, 0, 1700);
  assert.notEqual(key, saleSaveConfirmationKey({ ...base, splitCash: "800" }, 0, 1700));
  assert.notEqual(key, saleSaveConfirmationKey({ ...base, splitTransfer: "900" }, 0, 1700));
  assert.notEqual(key, saleSaveConfirmationKey({ ...base, splitCashToSale: "100" }, 0, 1700));
  assert.notEqual(key, saleSaveConfirmationKey({ ...base, paymentMode: "single" }, 0, 1700));
});
test("legacy drafts safely default to one method and changing customers clears split money", () => {
  const legacy = { ...emptySaleDraft, step: "customer" as const };
  const raw = { ...legacy } as Record<string, unknown>;
  delete raw.paymentMode;
  delete raw.splitCash;
  delete raw.splitTransfer;
  delete raw.splitCashToSale;
  const restored = readSaleDraft(JSON.stringify(raw));
  assert.equal(restored.paymentMode, "single");
  assert.equal(restored.splitCash, "0");
  assert.equal(restored.splitTransfer, "0");
  const modified = {
    ...emptySaleDraft, customerId: "old",
    paymentMode: "split" as const, paymentMethod: "mixed",
    splitCash: "700", splitTransfer: "1000", splitCashToSale: "100",
  };
  const reset = changeSaleCustomer(modified, "new");
  assert.equal(reset.paymentMode, "single");
  assert.equal(reset.paymentMethod, "");
  assert.equal(reset.splitCash, "0");
  assert.equal(reset.splitTransfer, "0");
  assert.equal(reset.splitCashToSale, "");
});


test("multi-method drafts restore selected POS methods and invalidate confirmed Review for each monetary change", () => {
  const draft = {
    ...emptySaleDraft, paymentMode: "multi" as const, paymentMethod: "mixed",
    paid: "1700", oldDebtPaid: "2200",
    multiMethods: ["cash","transfer","pos"] as ("cash" | "transfer" | "pos")[],
    multiReceived: { cash: "700", transfer: "2200", pos: "1000" },
    multiOldDebt: { cash: "0", transfer: "2200", pos: "0" },
  };
  const read = readSaleDraft(JSON.stringify(draft));
  assert.deepEqual(read.multiMethods, draft.multiMethods);
  assert.deepEqual(read.multiReceived, draft.multiReceived);
  assert.deepEqual(read.multiOldDebt, draft.multiOldDebt);
  const confirmed = saleSaveConfirmationKey(draft,2200,1700);
  assert.notEqual(confirmed,saleSaveConfirmationKey({ ...draft,
    multiReceived: { ...draft.multiReceived, pos: "999" } },2200,1700));
  assert.notEqual(confirmed,saleSaveConfirmationKey({ ...draft,
    multiOldDebt: { ...draft.multiOldDebt, transfer: "2199" } },2200,1700));
  assert.notEqual(confirmed,saleSaveConfirmationKey({ ...draft,
    multiMethods: ["cash","transfer"] },2200,1700));
  const switchedCustomer = { ...draft, ...changeSaleCustomer(draft,"another-customer") };
  assert.equal(switchedCustomer.paymentMode, "single");
  assert.equal(switchedCustomer.paid,"0");
  assert.equal(switchedCustomer.oldDebtPaid,"0");
  assert.deepEqual(switchedCustomer.multiMethods,[]);
  assert.deepEqual(switchedCustomer.multiReceived,{ cash:"0", transfer:"0", pos:"0" });
  assert.deepEqual(switchedCustomer.multiOldDebt,{ cash:"0", transfer:"0", pos:"0" });
});

test("restores observed crate swap on the same drink but not a changed line or customer",()=>{
  const crateTypeId="00000000-0000-4000-8000-000000000011";
  const offeredCatalogueId="00000000-0000-4000-8000-000000000012";
  const owedProductId="00000000-0000-4000-8000-000000000013";
  const observed={version:1,crateTypeId,offeredCatalogueId,owedProductId,bottles:Array<string>(20).fill(offeredCatalogueId)};
  const draft={
    ...emptySaleDraft,step:"review",customerId:"original",
    lines:[{productId:owedProductId,quantity:{crates:1,bottles:0,fraction:0}}],
    emptiesV2:{...emptySaleDraft.emptiesV2,mode:"actual",completeReturnSet:observed},
  };
  const restored=readSaleDraft(JSON.stringify(draft));
  assert.equal(restored.step,"review");
  assert.deepEqual(restored.emptiesV2.completeReturnSet,observed);
  assert.equal(changeSaleCustomer(restored,"other").emptiesV2?.completeReturnSet,undefined);
  const stale=readSaleDraft(JSON.stringify({...draft,lines:[]}));
  assert.equal(stale.step,"empties");
  assert.equal(stale.emptiesV2.completeReturnSet,null);
  for(const bottles of [[null],Array(121).fill(offeredCatalogueId)]){
    const invalid=readSaleDraft(JSON.stringify({...draft,emptiesV2:{
      ...draft.emptiesV2,completeReturnSet:{...observed,bottles},
    }}));
    assert.equal(invalid.step,"empties");
    assert.equal(invalid.emptiesV2.completeReturnSet,null);
  }
});
