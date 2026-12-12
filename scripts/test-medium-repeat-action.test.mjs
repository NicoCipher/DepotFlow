import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Run the real server action and loader without an app server or database.
// Only framework cache invalidation and the Supabase transport are replaced.
const owner = "00000000-0000-4000-8000-000000000001";
const business = "00000000-0000-4000-8000-000000000002";
const product = "00000000-0000-4000-8000-000000000003";
const crate = "00000000-0000-4000-8000-000000000004";
const request = "00000000-0000-4000-8000-000000000005";
const date = "2026-12-10";
const app = new URL("../src/", import.meta.url);
const hook = registerHooks({ resolve(specifier, context, next) {
  const stub = {
    "server-only": "",
    "next/cache": "export function revalidatePath() {}",
    "@/lib/supabase/server": "export async function createClient() { return globalThis.mediumRepeatDatabase; }",
  };
  if (Object.hasOwn(stub, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stub[specifier]), shortCircuit: true };
  return next(specifier.startsWith("@/") ? new URL(specifier.slice(2) + ".ts", app).href : specifier, context);
} });
const { reviewStockPurchase, saveStockDelivery } = await import("../src/lib/depot/delivery-actions.ts");
hook.deregister();

function fixture({ pool = 3, legacy = false, stockChanged = false } = {}) {
  const calls = [];
  let saved = false;
  const row = {
    id: product, name: "Medium Heineken", size: null, image_url: null,
    catalogue_product_id: "8c0fed6f-0241-4f32-b8fa-a35b16da2e69", is_active: false,
    bottles_per_crate: 20, bottles_returnable: true, bottle_type: null, crate_type_id: crate,
    product_catalogue: null, crate_types: { name: "Medium NB crate", pocket_count: 20,
      empty_family: "NB", variant: "medium-heineken20", is_legacy: legacy },
    stock: { total_bottles: 40 },
  };
  const receipt = { id: request, receivedOn: date, total: 18500, lines: [{
    name: row.name, productId: product, crates: 1, bottlesPerCrate: 20, returnable: true,
    fullCratesOut: 1, breweryReturnsOut: 1, brewery: "NB", costPerCrate: 18500, subtotal: 18500,
  }] };
  const success = data => ({ data, error: null });
  globalThis.mediumRepeatDatabase = {
    auth: { getUser: async () => ({ data: { user: { id: owner } } }) },
    from(table) {
      const q = {
        select(fields) {
          if (table === "products") assert.match(fields, /crate_types!products_crate_type_id_fkey\(name,pocket_count,empty_family,variant,is_legacy\)/);
          return q;
        },
        eq(field, value) { assert.deepEqual([field, value], ["business_id", business]); return q; },
        or(filter) { assert.equal(filter, "is_active.eq.true,purchase_only.eq.true"); return q; },
        order() { return q; },
        then(resolve, reject) {
          return Promise.resolve(success(table === "products" ? [row] : [])).then(resolve, reject);
        },
      };
      assert.ok(["products", "empty_crate_stock", "empty_bottle_stock"].includes(table));
      return q;
    },
    async rpc(name, args) {
      calls.push([name, args]);
      assert.equal(args.p_business_id, business);
      if (name === "stock_delivery_overview") return success({ businessId: business, returnedCrateStock: { NB: pool } });
      assert.equal(args.p_request_id, request);
      if (name === "stock_delivery_attempt") {
        assert.equal(args.p_received_on, date);
        assert.equal(args.p_lines[0].brewery_returns_out, 1);
        assert.equal(args.p_lines[0].expected_brewery_returns, pool);
        return success({ requestId: request, receivedOn: date, receipt: saved ? receipt : null, matches: true });
      }
      if (name === "commit_stock_delivery_attempt") {
        if (stockChanged) return { data: null, error: { code: "22023" } };
        saved = true;
        return success(receipt);
      }
      assert.equal(name, "dismiss_stock_delivery_attempt");
      assert.equal(args.p_expect_saved, false);
      return success(true);
    },
  };
  return { calls, receipt };
}
const entry = { productId: product, crates: "1", cost: "18500" };
const withReturns = { ...entry, fullCratesOut: "1", returnedOut: "1" };
test("repeat NB review and save carry the reviewed pool and retry the same receipt", async () => {
  const { calls, receipt } = fixture();
  const noEmpties = await reviewStockPurchase(business, owner, [entry], true);
  assert.equal(noEmpties.draft.lines[0].full_crates_out, 0);
  assert.equal(noEmpties.draft.items[0].product.returnedSets, 3);
  const reviewed = await reviewStockPurchase(business, owner, [withReturns]);
  assert.equal(reviewed.draft.lines[0].expected_brewery_returns, 3);
  assert.equal(reviewed.draft.returnsOut, 1);
  assert.deepEqual(await saveStockDelivery(business, owner, request, date, reviewed.draft.lines), { state: "saved", receipt });
  assert.deepEqual(await saveStockDelivery(business, owner, request, date, reviewed.draft.lines), { state: "saved", receipt });
  assert.equal(calls.filter(([name]) => name === "commit_stock_delivery_attempt").length, 1);
});
test("legacy crate metadata and absent pool cannot enable outgoing pooled sets", async () => {
  for (const overrides of [{ legacy: true }, { pool: 0 }]) {
    const { calls } = fixture(overrides);
    const result = await reviewStockPurchase(business, owner, [withReturns]);
    assert.ok("message" in result);
    assert.deepEqual(calls.map(([name]) => name), ["stock_delivery_overview"]);
  }
});
test("a stale save returns rejected only after discarding that exact unsaved attempt", async () => {
  const { calls } = fixture({ stockChanged: true });
  const result = await reviewStockPurchase(business, owner, [withReturns]);
  assert.equal((await saveStockDelivery(business, owner, request, date, result.draft.lines)).state, "rejected");
  assert.deepEqual(calls.map(([name]) => name), ["stock_delivery_overview", "stock_delivery_attempt",
    "commit_stock_delivery_attempt", "dismiss_stock_delivery_attempt"]);
});
