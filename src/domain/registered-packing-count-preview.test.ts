import assert from "node:assert/strict";
import { test } from "node:test";
import { readRegisteredPackingCountPreview } from "./packing-physical-crate-count.ts";

const businessId="a7300000-0000-4000-9000-000000000001";
const crateTypeId="a7300000-0000-4000-9000-000000000031";
const snapshot={businessId,crateTypeId,crateName:"Reviewed crate",businessDate:"2026-12-13",
  ordinary:2,packing:1,ordinaryRevision:"4",packingRevision:"5"};

test("registered Count preview reads a genuine empty bucket but not a missing one",()=>{
  assert.deepEqual(readRegisteredPackingCountPreview(snapshot,businessId,crateTypeId),snapshot);
  assert.equal(readRegisteredPackingCountPreview({...snapshot,packing:0},businessId,crateTypeId)?.packing,0);
  for (const change of [
    {packing:undefined},{ordinary:undefined},{ordinary:2147483647},{packingRevision:5},
    {crateName:" "},{crateName:undefined},{crateTypeId:businessId},{businessId:crateTypeId},{businessDate:"2026-02-30"},
  ]) assert.equal(readRegisteredPackingCountPreview({...snapshot,...change},businessId,crateTypeId),null);
});
