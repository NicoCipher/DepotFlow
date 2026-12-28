import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseBreweryCounts, parseBrewerySurplusRead } from "./brewery-surplus-empty-stock.ts";

test("accepts positive brewery counts and never infers a physical crate size", () => {
  assert.deepEqual(parseBreweryCounts({ NB: 2, GN: 1 }), { NB: 2, GN: 1 });
  for (const input of [{ NB: -1 }, { NB: 0 }, { NB: "2" }, { IB: 1.5 }, { Trophy: 1 }, { GN: 10000 }]) {
    assert.equal(parseBreweryCounts(input, 9999), null);
  }
});

test("ignores no malformed saved returns and reads only explicit family counts", () => {
  const valid = { totals: { IB: 1 }, returns: [{
    requestId: "d7e00000-0000-4000-8000-000000000051",
    customer: "Test customer", date: "2026-12-01", complete: [{ brewery: "IB", quantity: 2 }],
  }] };
  assert.deepEqual(parseBrewerySurplusRead(valid)?.returns[0].complete, { IB: 2 });
  valid.returns[0].complete.push({ brewery: "IB", quantity: 2 });
  assert.equal(parseBrewerySurplusRead(valid), null);
});
