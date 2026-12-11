import { strict as assert } from "node:assert";
import { test } from "node:test";
import { resolveOriginalSalesPreflight, type OriginalPilotAccess } from "./depot-sales-preflight.ts";

const unused = async (): Promise<never> => { throw new Error("unexpected fallback"); };

test("disabled rollout preserves the exact existing path", async () => {
  let calls = 0;
  assert.equal(await resolveOriginalSalesPreflight(false,
    async () => { calls++; return { data: "paused", error: null }; },
    async () => "ready"), "ready");
  assert.equal(calls, 0);
});

for (const access of ["ready", "paused", "not_selected", "unavailable"] as const) {
  test("preflight preserves disposition: " + access, async () => {
    assert.equal(await resolveOriginalSalesPreflight(true,
      async () => ({ data: access, error: null }), unused), access);
  });
}
test("only a missing RPC uses the legacy path exactly once", async () => {
  let calls = 0;
  const legacy = async (): Promise<OriginalPilotAccess> => { calls++; return "paused"; };
  assert.equal(await resolveOriginalSalesPreflight(true,
    async () => ({ data: null, error: { code: "PGRST202" } }), legacy), "paused");
  assert.equal(calls, 1);
  for (const code of ["42501", "42883", "PGRST301", "PGRST000", "57014", ""]) {
    assert.equal(await resolveOriginalSalesPreflight(true,
      async () => ({ data: "ready", error: { code } }), legacy), "unavailable");
  }
  assert.equal(calls, 1);
});
test("malformed replies and network errors fail closed", async () => {
  for (const data of [null, false, true, {}, ["ready"], "READY"]) {
    assert.equal(await resolveOriginalSalesPreflight(true,
      async () => ({ data, error: null }), unused), "unavailable");
  }
  assert.equal(await resolveOriginalSalesPreflight(true, unused, unused), "unavailable");
});
