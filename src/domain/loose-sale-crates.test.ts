import assert from "node:assert/strict";
import test from "node:test";
import { planLooseSaleCrates } from "./loose-sale-crates.ts";

const type = "a7300000-0000-4000-9000-000000000022";
const other = "a7300000-0000-4000-9000-000000000023";
const available = [{ crateTypeId: type, pocketCount: 20, available: 2 }];

test("three groups of six bottles can leave in one exact 20-pocket crate", () => {
  const quote = planLooseSaleCrates(6 + 6 + 6, [{ crateTypeId: type, quantity: 1 }], available);
  assert.deepEqual(quote, { crates: 1, pockets: 20, looseBottles: 18,
    items: [{ crateTypeId: type, pocketCount: 20, quantity: 1, expectedAvailable: 2 }] });
  assert.equal(planLooseSaleCrates(18, [], available).crates, 0);
});

test("partial packing is valid; charge and remaining bottles are not inferred", () => {
  const quote = planLooseSaleCrates(18, [{ crateTypeId: type, quantity: 1 }],
    [{ ...available[0], pocketCount: 12 }]);
  assert.equal(quote.pockets, 12, "Some bottles may leave outside of the crate.");
  assert.equal(quote.looseBottles, 18);
});

test("no stock borrowing across crate types, duplicate rows or negative counts", () => {
  for (const selection of [
    [{ crateTypeId: other, quantity: 1 }],
    [{ crateTypeId: type, quantity: 3 }],
    [{ crateTypeId: type, quantity: -1 }],
    [{ crateTypeId: type, quantity: 1 }, { crateTypeId: type, quantity: 1 }],
  ]) assert.throws(() => planLooseSaleCrates(18, selection, available));
  assert.throws(() => planLooseSaleCrates(0, [{ crateTypeId: type, quantity: 1 }], available));
});
