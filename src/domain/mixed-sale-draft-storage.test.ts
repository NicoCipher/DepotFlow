import assert from "node:assert/strict";
import { test } from "node:test";
import { checkoutDraftStorage } from "./checkout-draft-scope.ts";
import { packMixedDepotDrafts, unpackMixedDepotDrafts, mixedDepotDraftKey } from "./mixed-sale-draft-storage.ts";
import { emptySaleDraft } from "./sale-builder.ts";
import { readSaleDrafts, type SaleDrafts } from "./sale-drafts.ts";

const scope = { kind: "depot" as const, ownerId: "test-owner", businessId: "test-depot" };
const drafts: SaleDrafts = {
  version: 2,
  active: {
    id: "a7300000-0000-4000-9000-000000000051", pausedAt: null, saveUncertain: true,
    draft: { ...emptySaleDraft, step: "drinks", lines: [
      { productId: "test", priceMode: "retail", confirmedPriceMode: "retail",
        quantity: { crates: 0, fraction: 0, bottles: 1 } },
      { productId: "test", priceMode: "wholesale", confirmedPriceMode: "wholesale",
        quantity: { crates: 1, fraction: 0, bottles: 0 } },
    ] },
  },
  paused: [],
};

test("mixed draft namespace is separate and preserves the uncertain save marker and request ID", () => {
  assert.notEqual(mixedDepotDraftKey(scope), checkoutDraftStorage(scope).key);
  assert.notEqual(mixedDepotDraftKey(scope), checkoutDraftStorage({ kind: "shop", ownerId: scope.ownerId }).key);
  const raw = packMixedDepotDrafts(scope, drafts);
  const result = unpackMixedDepotDrafts(scope, raw);
  assert.equal(result.status, "loaded");
  assert.equal(result.state.active?.saveUncertain, true);
  assert.equal(result.state.active?.id, drafts.active?.id);
  assert.deepEqual(result.state.active?.draft.lines, drafts.active?.draft.lines);
  assert.equal(readSaleDrafts(raw).active, null);
});

test("wrong owner, depot or legacy format holds the stored candidate instead of treating it as missing", () => {
  const raw = packMixedDepotDrafts(scope, drafts);
  assert.deepEqual(unpackMixedDepotDrafts(scope, null), { status: "missing" });
  assert.deepEqual(unpackMixedDepotDrafts({ ...scope, businessId: "other" }, raw), { status: "held" });
  assert.deepEqual(unpackMixedDepotDrafts({ ...scope, ownerId: "other" }, raw), { status: "held" });
  assert.deepEqual(unpackMixedDepotDrafts(scope, JSON.stringify(drafts)), { status: "held" });
  assert.deepEqual(unpackMixedDepotDrafts(scope, "{"), { status: "held" });
});

test("ambiguous recovery cannot be silently turned into an ordinary editable draft", () => {
  const envelope = JSON.parse(packMixedDepotDrafts(scope, drafts));
  envelope.state.active.saveUncertain = "true";
  assert.deepEqual(unpackMixedDepotDrafts(scope, JSON.stringify(envelope)), { status: "held" });
  envelope.state.active.saveUncertain = true;
  envelope.state.active.id = "missing-original-request-id";
  assert.deepEqual(unpackMixedDepotDrafts(scope, JSON.stringify(envelope)), { status: "held" });
});
