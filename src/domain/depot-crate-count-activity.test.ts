import assert from "node:assert/strict";
import test from "node:test";
import { parseCountActivity, parseCountActivityCursor } from "./depot-crate-count-activity.ts";
import { countActivityEnabled } from "./depot-crate-count-activity-visibility.ts";

const event=(n=1)=>({requestId:"b5000000-0000-4000-9000-"+String(n).padStart(12,"0"),
  crateTypeId:"b5100000-0000-4000-9000-000000000000", businessDate:"2026-12-01",
  recordedAt:"2026-12-10T02:03:04.042001+00:00",kind:"ordinary_crate_count",previous:6,quantity:3,difference:-3});

test("count history preserves the business day, microsecond cursor, identity and variance",()=>{
  const seen=event();
  assert.deepEqual(parseCountActivity({events:[seen],next:null}),{events:[seen],next:null});
  assert.deepEqual(parseCountActivity({events:[],next:null}),{events:[],next:null});
});
test("count cursor advances at exactly the last item even when dates and times tie",()=>{
  const events=Array.from({length:20},(_,i)=>event(20-i));
  const next=parseCountActivityCursor(events.at(-1));
  assert.equal(parseCountActivity({events,next})?.next?.requestId,event().requestId);
  assert.equal(parseCountActivity({events,next:parseCountActivityCursor(events[0])}),null);
  assert.equal(parseCountActivity({events:[events[0]],next}),null);
});
test("reject ambiguous cursors and contradictory or combined-count values",()=>{
  const seen=event();
  for (const x of [null,{...seen,businessDate:"2026-02-30"},{...seen,recordedAt:"infinity"},{...seen,requestId:["not-a-scalar"]}])
    assert.equal(parseCountActivityCursor(x),null);
  for (const x of [{...seen,quantity:-1},{...seen,difference:3},{...seen,totalPhysical:6},{...seen,reservedPacking:3}])
    assert.equal(parseCountActivity({events:[x],next:null}),null);
  assert.equal(parseCountActivity({events:[seen,seen],next:null}),null);
});
test("the UI switch must be explicitly enabled",()=>{
  const old=process.env.DEPOTFLOW_EMPTY_CRATE_COUNT_ACTIVITY;
  try {
    delete process.env.DEPOTFLOW_EMPTY_CRATE_COUNT_ACTIVITY;
    assert.equal(countActivityEnabled(),false);
    process.env.DEPOTFLOW_EMPTY_CRATE_COUNT_ACTIVITY="true";
    assert.equal(countActivityEnabled(),false);
    process.env.DEPOTFLOW_EMPTY_CRATE_COUNT_ACTIVITY="1";
    assert.equal(countActivityEnabled(),true);
  }finally {
    if(old===undefined)delete process.env.DEPOTFLOW_EMPTY_CRATE_COUNT_ACTIVITY;
    else process.env.DEPOTFLOW_EMPTY_CRATE_COUNT_ACTIVITY=old;
  }
});
