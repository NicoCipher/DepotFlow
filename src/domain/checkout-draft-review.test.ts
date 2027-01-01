import assert from "node:assert/strict";
import { test } from "node:test";
import { emptySaleDraft, salePriceUnitLabel, type SaleCatalog, type SaleDraft, type SaleProduct } from "./sale-builder.ts";
import { EXACT_CHECKOUT_PRICE_VERSION, FIVE_NAIRA_PRICE_VERSION, LEGACY_BASKET_PRICE_VERSION } from "./exact-checkout-review.ts";
import { exactQuantityPreview } from "./exact-checkout-draft.ts";
import { pausedSalePreview } from "./checkout-draft-review.ts";

const star: SaleProduct = {
  id: "a7300000-0000-4000-9000-000000000041",
  name: "Star Radler", size: "45 cl", image_url: null,
  available: 80, bottles_per_crate: 20, full_crate_price: 8000,
  half_crate_price: null, quarter_crate_price: null, bottle_price: 500,
  crate_type_id: "crate", bottles_returnable: true, bottle_type: "glass",
  crate_type: { name: "Star", is_legacy: false, pocket_count: 20, empty_family: "Test" },
};
const goldberg: SaleProduct = {
  ...star, id: "a7300000-0000-4000-9000-000000000042", name: "Goldberg", size: "60 cl",
  bottles_per_crate: 12, full_crate_price: 10300, half_crate_price: 3000, bottle_price: null,
  crate_type: { ...star.crate_type!, pocket_count: 12 },
};
const catalog: SaleCatalog = {
  products: [star, goldberg], customers: [], crateTypes: [], swapRules: [],
};
function line(product: SaleProduct, bottles = 2, mode: "wholesale" | "retail" = "wholesale") {
  return { productId: product.id, priceMode: mode, confirmedPriceMode: mode, quantity: { crates: 0, fraction: 0 as const, bottles } };
}
const draft: SaleDraft = { ...emptySaleDraft, salePricingChoice: "wholesale", lines: [line(star)] };
const version = EXACT_CHECKOUT_PRICE_VERSION;

test("paused wholesale bottles use the crate rate, including drinks without a retail price", () => {
  assert.equal(pausedSalePreview(draft, catalog, version).total, 800);
  const second = { ...draft, lines: [line(goldberg)] };
  assert.deepEqual(pausedSalePreview(second, catalog, version), { total: 1720, warnings: [] });
  const mixed = { ...draft, lines: [line(goldberg), line(star, 2, "retail")], oldDebtPaid: "500" };
  assert.equal(pausedSalePreview(mixed, catalog, version).total, 2720);
});

test("paused previews respect the active depot's pricing version", () => {
  const products = [star, goldberg].map(p => ({ ...p, full_crate_price: p.bottles_per_crate * 101 }));
  const pair = { ...draft, lines: [line(star, 1), line(goldberg, 1)] };
  const preview = (v: Parameters<typeof pausedSalePreview>[2]) => pausedSalePreview(pair, { ...catalog, products }, v);
  assert.equal(preview(LEGACY_BASKET_PRICE_VERSION).total, 210);
  assert.equal(preview(version).total, 220);
  assert.equal(preview(FIVE_NAIRA_PRICE_VERSION).total, 210);
});

test("unconfirmed, empty and invalid baskets never advertise a payable amount", () => {
  assert.equal(pausedSalePreview(emptySaleDraft, catalog, version).total, undefined);
  const old = { ...draft, lines: [{ ...line(star), confirmedPriceMode: undefined }] };
  assert.equal(pausedSalePreview(old, catalog, version).total, undefined);
  for (const products of [[], [{ ...star, available: 1 }]]) {
    const preview = pausedSalePreview(draft, { ...catalog, products }, version);
    assert.equal(preview.total, undefined);
    assert.ok(preview.warnings.length);
  }
});

test("legacy retail stays retail and unsupported wholesale loose bottles cannot fall back to retail", () => {
  const retail = { ...draft, salePricingChoice: "retail" as const, lines: [line(star, 2, "retail")] };
  assert.equal(pausedSalePreview(retail, catalog, null).total, 1000);
  assert.equal(pausedSalePreview(draft, catalog, null).total, undefined);
});

test("a mixed-size order includes fractional crates and loose bottles, excluding payments", () => {
  const mixed = {
    ...draft,
    paid: "14960",
    lines: [
      { ...line(goldberg), quantity: { crates: 1, fraction: 2 as const, bottles: 1 } },
      line(star),
    ],
  };
  assert.deepEqual(pausedSalePreview(mixed, catalog, version), { total: 14960, warnings: [] });
});

test("a changed price or pack size needs review before a paused total is trustworthy", () => {
  for (const stale of [{ priceSnapshot: "old" }, { crateSizeSnapshot: 24 }]) {
    const preview = pausedSalePreview({ ...draft, lines: [{ ...line(star), ...stale }] }, catalog, version);
    assert.equal(preview.total, undefined);
    assert.match(preview.warnings.join(" "), /changed/i);
  }
});

test("unfinished pricing units keep eighth-crates distinct from equal loose quantities", () => {
  assert.equal(salePriceUnitLabel({crates: 0, fraction: 0, eighths: 3, bottles: 1}), "⅜ crate + 1 bottle");
  assert.equal(salePriceUnitLabel({crates: 0, fraction: 0, bottles: 10}), "10 bottles");
  assert.equal(salePriceUnitLabel({crates: 1, fraction: 2, bottles: 1}), "1½ crates + 1 bottle");
});

test("nineteen physical bottles can have two different wholesale pricing selections", () => {
  const loose = { crates:1, fraction:0 as const, bottles:7 };
  const half = { crates:1, fraction:2 as const, bottles:1 };
  const a = exactQuantityPreview(goldberg, loose, "wholesale", version);
  const b = exactQuantityPreview(goldberg, half, "wholesale", version);
  assert.deepEqual(a, {totalBottles:19,lineTotal:16310});
  assert.deepEqual(b, {totalBottles:19,lineTotal:14160});
  assert.equal(salePriceUnitLabel(loose), "1 crate + 7 bottles");
  assert.equal(salePriceUnitLabel(half), "1½ crates + 1 bottle");
});
