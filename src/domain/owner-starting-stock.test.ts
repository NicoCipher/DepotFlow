import assert from "node:assert/strict";
import test from "node:test";
import { parseOwnerStartingStock } from "./owner-starting-stock.ts";

const id = "aa100000-0000-4000-8000-000000000001";
const item = { id: "aa100000-0000-4000-8000-000000000002", name: "Goldberg", full: 1, loose: 2, pack: 12, selling: 10000 };
const ready = { businessId: id, state: "ready", count: 1, reviewToken: "a".repeat(64) };
test("independently released code and SQL use the same valid receipt", () => {
  assert.equal(parseOwnerStartingStock(ready, id)?.state, "ready");
  assert.deepEqual(parseOwnerStartingStock({...ready, deferredCount: 10, items: [item]}, id),
    { state: "ready", token: ready.reviewToken, count: 1, deferredCount: 10, items: [item] });
  assert.deepEqual(parseOwnerStartingStock({ businessId: id, state: "posted", count: 17 }, id),
    { state: "posted", count: 17, deferredCount: 0 });
});
test("malformed or mis-scoped preview never enables stock posting", () => {
  assert.equal(parseOwnerStartingStock({...ready, deferredCount: 10 }, id), null);
  assert.equal(parseOwnerStartingStock({...ready, deferredCount: 10, items: [{...item, full: 0, loose: 0}]}, id), null);
  assert.equal(parseOwnerStartingStock({...ready, count: 2, deferredCount: 10, items: [item,item]}, id), null);
  assert.equal(parseOwnerStartingStock({...ready, businessId: item.id }, id), null);
});
