import assert from "node:assert/strict";
import test from "node:test";
import { applyPooledPurchaseCounts, pooledPurchaseGroups, completeBreweryChoices, mediumNbQuickSelection, positiveWhole, readDeliveryReceipt, reviewDelivery, type DeliveryProduct } from "./stock-deliveries.ts";

const trophy = { id: "a", name: "Trophy", image: null, crateTypeId: "12", crateName: "International Breweries 12",
  bottlesPerCrate: 12, stock: 7, empties: 23, returnable: true } satisfies DeliveryProduct;
const castle = { ...trophy, id: "b", name: "Castle Lite", stock: 93 };
const fish = { ...trophy, id: "c", name: "Flying Fish", crateTypeId: "20", crateName: "International Breweries 20", bottlesPerCrate: 20, empties: 3 };
const entries = [
  { productId: "c", crates: "3", cost: "14840" },
  { productId: "b", crates: "3", cost: "9600" },
  { productId: "a", crates: "20", cost: "8200" },
];

test("one purchase preserves each drink's separate cost and shares only exact matching empties", () => {
  const r = reviewDelivery(entries, [trophy, castle, fish]);
  assert.equal(r.total, 237320);
  assert.equal(r.crates, 26);
  assert.deepEqual(r.items.map(line => line.subtotal), [44520, 28800, 164000]);
  assert.deepEqual(r.lines.map(l => [l.product_id, l.expected_empties, l.expected_stock]), [
    ["a", 23, 7], ["b", 3, 93], ["c", 3, 7],
  ]);
  assert.deepEqual(r.empties.map(e => e.used), [23, 3]);
});

test("does not silently substitute from a different crate type or accept a repeated drink", () => {
  assert.throws(() => reviewDelivery(entries, [{ ...trophy, empties: 22 }, castle, { ...fish, empties: 20 }]), /matching empty crates/);
  assert.throws(() => reviewDelivery([entries[0], entries[0]], [fish]), /once/);
});

test("rejects invalid numbers and unsigned totals", () => {
  for (const input of ["", "0", "3.5", "-1", "1e2", "Infinity", "1,000"]) assert.equal(positiveWhole(input, 1000), null);
  assert.equal(positiveWhole(" 0003 ", 1000), 3);
  assert.throws(() => reviewDelivery([{ ...entries[0], cost: "" }], [fish]), /cost per crate/);
  assert.throws(() => reviewDelivery([{ ...entries[0], crates: "107374183" }], [fish]), /Check the quantity/);
});

test("does not confirm malformed saved purchase totals", () => {
  const receipt = { id: "receipt-id", receivedOn: "2026-12-07", total: 164000,
    lines: [{ productId: trophy.id, name: trophy.name, crates: 20, costPerCrate: 8200, subtotal: 164000 }] };
  assert.deepEqual(readDeliveryReceipt(receipt), receipt);
  assert.equal(readDeliveryReceipt({ ...receipt, total: 163999 }), null);
  assert.equal(readDeliveryReceipt({ ...receipt, lines: [null] }), null);
});


test("an out-of-stock pack can be purchased without using empty crates", () => {
  const pack = { ...trophy, id: "pack", returnable: false, stock: 0, empties: 0 };
  const result = reviewDelivery([{ productId: "pack", crates: "3", cost: "9700" }], [pack]);
  assert.equal(result.total, 29100);
  assert.equal(result.packs, 3);
  assert.equal(result.crates, 0);
  assert.deepEqual(result.empties, []);
  assert.equal(result.lines[0].expects_empties, false);
});

test("half of a 12-pack returnable adds six bottles and exact purchase cost, not a full empty crate", () => {
  const half = { productId: "a", crates: "", loose: 6, cost: "8451" };
  const r = reviewDelivery([half], [{ ...trophy, empties: 0 }]);
  assert.deepEqual(r.empties, []);
  assert.equal(r.lines[0].loose_bottles, 6);
  assert.equal(r.total, 4225.5);
  assert.equal(r.crates, 0);
  assert.equal(r.loose, 6);
  const mixed = reviewDelivery([{ ...half, crates: "1" }], [trophy]);
  assert.equal(mixed.total, 12676.5);
  assert.equal(mixed.empties[0].used, 1);
  assert.throws(() => reviewDelivery([half], [{ ...trophy, returnable: false }]), /Enter/);
  const receipt = { id: "receipt", receivedOn: "2026-12-10", total: r.total,
    lines: [{ productId: "a", name: "Trophy", crates: 0, looseBottles: 6,
      bottlesPerCrate: 12, costPerCrate: 8451, subtotal: 4225.5, returnable: true }] };
  assert.deepEqual(readDeliveryReceipt(receipt), receipt);
  assert.equal(readDeliveryReceipt({ ...receipt, total: 4230 }), null);
});


test("purchase only deducts the matching empty bottles and crates the owner entered", () => {
  const p = { ...trophy, bottleType: "trophy", emptyBottles: 8 };
  const item = { productId: p.id, crates: "0", loose: 6, cost: "8450", outCrates: "1", outBottles: "5" };
  const receipt = reviewDelivery([item], [p]);
  assert.equal(receipt.cratesOut, 1);
  assert.equal(receipt.bottlesOut, 5);
  assert.equal(receipt.lines[0].expected_empty_bottles, 8);
  assert.equal(receipt.total, 4225);
  assert.throws(() => reviewDelivery([item], [{ ...p, emptyBottles: 4 }]), /Not enough matching empty bottles/);
});

test("returned complete sets are selected explicitly and shared across the brewery once", () => {
  const a = { ...trophy, empties: 1, brewery: "IB" as const, returnedSets: 3 };
  const b = { ...fish, empties: 0, brewery: "IB" as const, returnedSets: 3 };
  const lines = [{ productId: a.id, crates: "3", cost: "8450" }, { productId: b.id, crates: "1", cost: "14000" }];
  assert.throws(() => reviewDelivery(lines, [a, b]), /matching empty crates/);
  assert.equal(reviewDelivery(lines, [a, b], true).returnsOut, 0);
  const confirmed = [{ ...lines[0], returnedOut: "2" }, { ...lines[1], returnedOut: "1" }];
  const r = reviewDelivery(confirmed, [a, b]);
  assert.equal(r.cratesOut, 1);
  assert.equal(r.returnsOut, 3);
  assert.deepEqual(r.lines.map(l => [l.brewery_returns_out,l.expected_brewery_returns]), [[2,3],[1,1]]);
  assert.throws(() => reviewDelivery([confirmed[0], { ...confirmed[1], crates: "2", returnedOut: "2" }], [a, b]), /Not enough returned/);
  assert.throws(() => reviewDelivery([{ ...confirmed[1], crates: "", loose: 10 }], [b]), /what went out/);
});

test("known full IB swap reduces the identified source count, not the brewery pool", () => {
  const a = { ...trophy, empties: 1, brewery: "IB" as const, returnedSets: 4 };
  const b = { ...fish, empties: 0, brewery: "IB" as const, returnedSets: 4,
    compatibleEmpty: { id: a.crateTypeId, name: a.crateName, before: a.empties } };
  const aLine = { productId: a.id, crates: "1", cost: "8450" };
  const bLine = { productId: b.id, crates: "1", cost: "14000", swapOut: "1" };
  const r = reviewDelivery([bLine], [a, b]);
  assert.equal(r.cratesOut, 1);
  assert.equal(r.returnsOut, 0);
  assert.equal(r.lines[0].alternate_crate_id, a.crateTypeId);
  assert.throws(() => reviewDelivery([aLine, bLine], [a, b]), /Not enough International Breweries 12 empties/);
});

test("54 International Breweries sets can be selected once across the five invoice drinks", () => {
  const ib = [trophy, castle, fish, {...trophy,id:"d",name:"Budweiser"}, {...trophy,id:"e",name:"Trophy Stout"}]
    .map(p => ({...p, brewery:"IB" as const, returnedSets:107}));
  const pack = {...trophy,id:"p",name:"Cans",returnable:false,brewery:"IB" as const,returnedSets:107};
  const nb = {...trophy,id:"n",name:"NB Lager",brewery:"NB" as const,returnedSets:1};
  const basket = [...ib, pack, nb].map((p,i) => ({productId:p.id,crates:String([40,7,4,2,1,4,2][i]),cost:"8200"}));
  const draft = reviewDelivery(basket,[...ib,pack,nb],true);
  const [ibChoice,nbChoice] = completeBreweryChoices(draft.items);
  assert.equal(ibChoice.required,54);
  assert.equal(ibChoice.canUseAll,true);
  assert.equal(nbChoice.canUseAll,false);
  const selected = basket.map(line => Object.hasOwn(ibChoice.quantities,line.productId)
    ? {...line,returnedOut:String(ibChoice.quantities[line.productId])} : line);
  const review = reviewDelivery(selected,[...ib,pack,nb]);
  assert.equal(review.returnsOut,54);
  assert.deepEqual(review.returnedEmpties.map(g => [g.brewery,g.before-g.used]),[["IB",53]]);
  assert.equal(review.lines.reduce((n,l) => n+(l.brewery_returns_out ?? 0),0),54);
  assert.equal(review.lines.find(l => l.product_id==="n")?.brewery_returns_out,undefined);
  assert.equal(draft.returnsOut,0);
});

test("sealed packs carry no crate and never consume an empties balance", () => {
  const cans: DeliveryProduct = { ...trophy, id: "cans", name: "Amstel Can", stock: 0, empties: 0,
    crateTypeId: null, bottlesPerCrate: 24, purchaseOnly: true, returnable: false };
  const entry = { productId: cans.id, crates: "2", cost: "14000" };
  const reviewed = reviewDelivery([entry], [cans]);
  assert.deepEqual(reviewed.lines[0], {
    product_id: "cans", crates: 2, cost_per_crate: 14000, bottles_per_crate: 24, crate_type_id: null,
    expected_stock: 0, expected_empties: 0, expects_empties: false,
  });
  assert.equal(reviewed.total, 28000);
  assert.deepEqual(reviewed.empties, []);
  assert.throws(() => reviewDelivery([{ ...entry, fullCratesOut: "1" }], [cans]), /what went out/);
  assert.throws(() => reviewDelivery([entry], [{ ...cans, returnable: true }]), /No verified crate/);
  const line = { productId: "cans", name: "Amstel Can", crates: 2, subtotal: 28000, costPerCrate: 14000,
    packKind: "carton_cans", returnable: false, bottlesPerCrate: 24 };
  const receipt = {id:"pack",receivedOn:"2026-12-12",total:28000,lines:[line]};
  assert.deepEqual(readDeliveryReceipt(receipt), receipt);
  for (const malformed of [{ ...line, returnable: true }, { ...line, fullCratesOut: 0 }, { ...line, emptyBottlesOut: 1 }]) {
    assert.equal(readDeliveryReceipt({ ...receipt, lines:[malformed] }), null);
  }
});

test("offer the Medium Heineken NB shortcut at zero but never select it automatically", () => {
  const medium = {...trophy, catalogueId:"8c0fed6f-0241-4f32-b8fa-a35b16da2e69",
    crateTypeId:"medium-20",bottlesPerCrate:20,purchaseOnly:true,brewery:"NB" as const,returnedSets:4,empties:0};
  const line = {productId: medium.id, crates:"2", cost:"18000"};
  const before = reviewDelivery([line],[medium]);
  assert.equal(before.lines[0].full_crates_out,0);
  assert.equal(before.lines[0].brewery_returns_out,undefined);
  const quick = mediumNbQuickSelection(medium,2,0,2);
  assert.deepEqual(quick,{fullCratesOut:"2",returnedOut:"2",swapOut:""});
  const after = reviewDelivery([{...line,...quick}],[medium]);
  assert.equal(after.lines[0].brewery_returns_out,2);
  assert.equal(after.lines[0].expected_brewery_returns,4);
  assert.equal(after.lines[0].expected_empties,0);
  assert.equal(mediumNbQuickSelection(medium,2,0,3),null);
  assert.equal(mediumNbQuickSelection(medium,2,1,0),null);
  assert.equal(mediumNbQuickSelection({...medium,catalogueId:"other-nb"},2,0,0),null);
});

test("a first drink and stocked drink share the exact empty crate count on one review", () => {
  const ice = { ...trophy, id: "0-new", firstCatalogueId: "published-ice", name: "Big Ice", stock: 0, empties: 3, purchaseOnly: true };
  const stocked = { ...trophy, empties: 3 };
  const cart = [{ productId: ice.id, crates: "1", cost: "16850" },
    { productId: stocked.id, crates: "2", cost: "9300" }];
  assert.throws(() => reviewDelivery(cart, [ice, stocked]), /how many full empties went out for Big Ice/);
  assert.equal(reviewDelivery(cart, [ice, stocked], true).total, 35450);
  const missingStockedOut = [{ ...cart[0], fullCratesOut: "1" }, cart[1]];
  assert.throws(() => reviewDelivery(missingStockedOut, [ice, stocked]), /how many full empties went out for Trophy/);
  const sent = [missingStockedOut[0], { ...cart[1], fullCratesOut: "2" }];
  const reviewed = reviewDelivery(sent, [ice, stocked]);
  assert.equal(reviewed.total, 35450);
  assert.equal(reviewed.cratesOut, 3);
  assert.deepEqual(reviewed.lines.map(l => [l.catalogue_id, l.expected_empties]), [["published-ice", 3], [undefined, 2]]);
  assert.throws(() => reviewDelivery(sent, [{ ...ice, crateTypeId: null }, stocked]), /Check what went out/);
});

test("actual pooled brewery counts can be partial across multiple breweries without spending exact crates or loose bottles", () => {
  const nb1 = { ...trophy, id: "nb-a", crateTypeId: "nb-12", brewery: "NB" as const, returnedSets: 8 };
  const nb2 = { ...fish, id: "nb-b", crateTypeId: "nb-20", brewery: "NB" as const, returnedSets: 8 };
  const ib = { ...trophy, brewery: "IB" as const, returnedSets: 7 };
  const gn = { ...trophy, id: "gn-a", crateTypeId: "gn-12", brewery: "GN" as const, returnedSets: 4 };
  const products = [nb1, nb2, ib, gn];
  const cart = [{ productId: nb2.id, crates: "2", cost: "8000" },
    { productId: nb1.id, crates: "1", cost: "8000" },
    { productId: ib.id, crates: "2", cost: "8000" },
    { productId: gn.id, crates: "0", loose: 3, cost: "8000", outBottles: "3" }];
  const draft = reviewDelivery(cart.map(({ outBottles: _ignored, ...line }) => line), products, true);
  assert.deepEqual(pooledPurchaseGroups(draft.items).map(group => [group.brewery, group.max]), [["NB", 3], ["IB", 2]]);
  const lines = applyPooledPurchaseCounts(cart, draft.items, { NB: "2", IB: "1" });
  const review = reviewDelivery(lines, products);
  assert.equal(review.crates, 5);
  assert.equal(review.loose, 3);
  assert.equal(review.cratesOut, 0);
  assert.equal(review.bottlesOut, 0);
  assert.deepEqual(review.returnedEmpties.map(row => [row.brewery, row.before, row.used]), [["IB", 7, 1], ["NB", 8, 2]]);
  assert.deepEqual(review.lines.filter(row => row.brewery_returns_out).map(row => [row.product_id, row.brewery_returns_out, row.expected_brewery_returns]), [["a", 1, 7], ["nb-a", 1, 8], ["nb-b", 1, 7]]);
  assert.throws(() => applyPooledPurchaseCounts(cart, draft.items, { NB: "4" }), /up to 3/);
  assert.throws(() => applyPooledPurchaseCounts(cart, draft.items, { NB: "1.5" }), /up to 3/);
  assert.throws(() => applyPooledPurchaseCounts(cart, draft.items, { GN: "1" }), /cannot be used/);
  const exactOnly = reviewDelivery(draft.items.slice(0, 1).map(({ product }) => ({ productId: product.id, crates: "1", cost: "8000" })), [{ ...nb2, returnedSets: 0 }], true);
  assert.deepEqual(pooledPurchaseGroups(exactOnly.items), []);
  assert.throws(() => applyPooledPurchaseCounts(cart, exactOnly.items, { NB: "1" }), /cannot be used/);
});
