import assert from "node:assert/strict";
import test from "node:test";
import { canRunCrateCountRehearsal, CRATE_COUNT_FIXTURE_BUSINESS } from "./depot-crate-count-rehearsal.ts";

test("crate-count rehearsal is restricted to the explicit CI fixture on exact loopback", () => {
  const config = { ci: "true", loopback: "I_VERIFY_DISPOSABLE_LOOPBACK_ONLY",
    enabled: "I_VERIFY_SYNTHETIC_CRATE_COUNT_ONLY", supabaseUrl: "http://127.0.0.1:54321",
    businessId: CRATE_COUNT_FIXTURE_BUSINESS };
  assert.equal(canRunCrateCountRehearsal(config), true);
  for (const mismatch of [{ ci: undefined }, { enabled: "true" }, { loopback: undefined },
    { businessId: "89b00000-0000-4000-9000-000000000021" },
    { supabaseUrl: "http://127.0.0.1:54321/" }, { supabaseUrl: "https://example.supabase.co" }])
    assert.equal(canRunCrateCountRehearsal({ ...config, ...mismatch }), false);
});
