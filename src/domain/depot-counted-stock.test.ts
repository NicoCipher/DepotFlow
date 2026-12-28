import assert from "node:assert/strict";
import { test } from "node:test";
import { countedDepotStock } from "./depot-counted-stock.ts";

test("stock view preserves checked zero, exact splits, and absence separately", () => {
  const base = { ready: true, needsMappingReview: false, pockets: 12 };
  const rows = countedDepotStock({ ids: ["a","b","c","d"], revision: "v" }, [
    { ...base, catalogueId:"a", fullCrates:0, looseBottles:0 },
    { ...base, catalogueId:"b", countPackKind:"carton_cans", pockets:24, fullCrates:2, looseBottles:30 },
    { ...base, catalogueId:"c", needsMappingReview:true, fullCrates:1, looseBottles:3 },
    { ...base, catalogueId:"other", fullCrates:1, looseBottles:3 },
  ]);
  assert.deepEqual(rows.map(row=>[row.id,row.full,row.loose,row.total]),[
    ["a",0,0,0], ["b",2,30,78], ["c",1,3,null], ["d",null,null,null],
  ]);
  assert.equal(rows[1].kind,"carton_cans");
});
