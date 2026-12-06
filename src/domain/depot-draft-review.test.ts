import test from "node:test";
import assert from "node:assert/strict";
import { depotDraftReview } from "./depot-draft-review.ts";
import type { BulkDrinkCount } from "./depot-bulk-counts.ts";
import type { OpeningPriceDrafts } from "./depot-opening-prices.ts";
import type { OpeningReturns } from "./opening-returns.ts";

const id = "00000000-0000-4000-8000-000000000001";
const rev = "00000000-0000-4000-8000-000000000002";
const selection = { ids: [id], revision: rev };
const count: BulkDrinkCount = { catalogueId:id, pockets:12, ready:true, needsMappingReview:false,
  countPackKind:"crate", fullCrates:0, looseBottles:3 };
const pricing: OpeningPriceDrafts = { selectionRevision:rev, rows:[{
  id, name:"Goldberg", units:12, kind:"crate", needsReview:false, basisChanged:false,
  revision:rev, cost:null, selling:9000, loose:null,
}] };
const returns: OpeningReturns = { version:1, revision:rev, legacyNeedsRecount:false,
  counts:{ NB:{"complete:nb":1,"bottle:radler":3}, IB:{}, GN:{} },
  options:[
    { key:"complete:nb", brewery:"NB", kind:"complete", label:"Complete NB returns" },
    { key:"bottle:radler", brewery:"NB", kind:"bottle", label:"Star Radler bottles" },
  ],
};
test("opening draft review preserves a checked zero and keeps incomplete returns separate",()=>{
  const review=depotDraftReview(selection,[count],pricing,returns);
  assert.equal(review?.rows[0]?.full,0);
  assert.equal(review?.rows[0]?.looseCount,3);
  assert.equal(review?.rows[0]?.cost,null);
  assert.deepEqual(review?.returnGroups[0]?.lines.map(x=>[x.kind,x.quantity]),[["complete",1],["bottle",3]]);
  assert.deepEqual(review?.returnGroups[1]?.lines,[]);
});

test("incomplete, unavailable or inconsistent draft inputs do not produce a summary",()=>{
  const cases: Parameters<typeof depotDraftReview>[] = [
    [{...selection,revision:null},[count],pricing,returns],
    [selection,[{...count,looseBottles:null}],pricing,returns],
    [selection,[{...count,needsMappingReview:true}],pricing,returns],
    [selection,[count],{...pricing,selectionRevision:id},returns],
    [selection,[count],{...pricing,rows:[{...pricing.rows[0],basisChanged:true}]},returns],
    [selection,[count],{...pricing,rows:[{...pricing.rows[0],kind:"carton_cans"}]},returns],
    [selection,[count],{...pricing,rows:[{...pricing.rows[0],selling:null}]},returns],
    [selection,[count],pricing,{...returns,counts:{NB:{},IB:{}}}],
    [selection,[count],pricing,{...returns,legacyNeedsRecount:true}],
    [selection,[count],pricing,null],
  ];
  for(const inputs of cases) assert.equal(depotDraftReview(...inputs),null);
});
