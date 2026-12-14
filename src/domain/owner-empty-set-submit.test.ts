import test from "node:test";
import assert from "node:assert/strict";
import { checkConfirmedEmptySets, prepareEmptySetSave, saveConfirmedEmptySets } from "./owner-empty-set-submit.ts";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const r = {
  productId: id(1), crateTypeId: id(2), bottleType: "Goldberg", pockets: 12, typedCrates: 5,
  crateRevision: "9007199254740993", looseBottles: 52, businessDate: "2026-12-14",
};
const args = prepareEmptySetSave(id(3), id(4), r, 4, 4)!;
const receipt = { requestId: id(4), businessDate: r.businessDate, crateTypeId: id(2), bottleType: "Goldberg",
  completeSetsAdded: 4, bareCratesUsed: 4, looseBottlesUsed: 48, typedCratesRemaining: 1, looseBottlesRemaining: 4 };

test("requires hands-on confirmation and preserves exact revision text", () => {
  assert.equal(args.p_crate_revision, "9007199254740993");
  assert.equal(Object.isFrozen(args), true);
  for (const [bare, packed] of [[0,1],[6,4],[3,4],[4,5],[4,-1],[4,3.5],[4,0]]) {
    assert.equal(prepareEmptySetSave(id(3), id(4), r, bare, packed), null);
  }
  assert.equal(prepareEmptySetSave(id(3), id(4), {...r, crateRevision:"9223372036854775808"}, 4, 4), null);
  assert.equal(prepareEmptySetSave(id(3), id(4), {...r, looseBottles:47}, 4, 4), null);
});

test("lost reply recovers only the exact submitted stock movement", async () => {
  let original: unknown;
  const first = await saveConfirmedEmptySets(args, async sent => {
    original = sent;
    throw Error("reply lost");
  });
  assert.deepEqual(first, {status:"uncertain"});
  assert.deepEqual(await checkConfirmedEmptySets(args, async sent => {
    assert.deepEqual(sent, {p_business:id(3),p_request:id(4)});
    return { status:"saved", receipt };
  }), {status:"saved",receipt});
  for (const mismatched of [{...receipt,requestId:id(5)},{...receipt,looseBottlesRemaining:16},{...receipt,bottleType:"33"}]) {
    assert.deepEqual(await checkConfirmedEmptySets(args,async () => ({status:"saved",receipt:mismatched})),first);
  }
  assert.deepEqual(await checkConfirmedEmptySets(args,async () => ({status:"not_seen"})),first);
  assert.deepEqual(await saveConfirmedEmptySets(args,async sent => {
    assert.equal(original,sent);
    return receipt;
  }), {status:"saved",receipt});
});
