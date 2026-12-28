import assert from "node:assert/strict";
import test from "node:test";
import { canRehearseIssuedCrateSale, readIssuedCrateSaleRecovery, readIssuedCrateOwnerReceipt, syntheticIssuedCrateDepot } from "./depot-issued-crate-recovery.ts";

const gate = { disposable: "I_VERIFY_DISPOSABLE_LOOPBACK_ONLY",
  supabaseUrl: "http://127.0.0.1:54321", ci: "true",
  writes: "I_VERIFY_SYNTHETIC_CRATE_SALE_ONLY", businessId: syntheticIssuedCrateDepot };

test("the crate writer needs the separate synthetic-only loopback gate", () => {
  assert.equal(canRehearseIssuedCrateSale(gate), true);
  for (const override of [
    { disposable: undefined }, { writes: "I_VERIFY_SYNTHETIC_WRITES_ONLY" }, { ci: true },
    { supabaseUrl: "https://example.supabase.co" }, { supabaseUrl: "http://localhost:54321" },
    { businessId: "a7300000-0000-4000-9000-000000000001" },
  ]) assert.equal(canRehearseIssuedCrateSale({ ...gate, ...override }), false);
});

const cash = { receivedCash: 8000, receivedTransfer: 4300, amount: 300 };
const crate = { crateTypeId: "a7410000-0000-4000-9000-000000000032", family: "IB", pocketCount: 12, quantity: 1 };
const saleId = "a7410000-0000-4000-9000-000000000271";
const reply = { saleId, status: "saved", unpaidCashChange: cash, extraEmptyCrate: crate };
const expected = { ...cash, ...crate };

test("recovery requires the full exact receipt, not an ordinary saved status", () => {
  assert.deepEqual(readIssuedCrateSaleRecovery(reply, expected), { saleId, unpaidCashChange: cash, extraEmptyCrate: crate });
  for (const patch of [
    { status: "unknown" }, { status: "closed" }, { saleId: "text" },
    { extraEmptyCrate: null }, { extraEmptyCrate: { ...crate, quantity: 2 } },
    { unpaidCashChange: undefined }, { unpaidCashChange: { ...cash, amount: 500 } },
  ]) assert.equal(readIssuedCrateSaleRecovery({ ...reply, ...patch }, expected), null);
  assert.equal(readIssuedCrateSaleRecovery(reply, { ...expected, family: "NB" }), null);
});

test("owner receipt binds change and the physical crate to the exact paid sale", () => {
  assert.deepEqual(readIssuedCrateOwnerReceipt(reply, saleId, 12000),
    { kind: "verified", changeOwed: 300, pocketCount: 12 });
  assert.deepEqual(readIssuedCrateOwnerReceipt({ saleId, status: "saved" }, saleId, 12000),
    { kind: "none" });
  for (const bad of [
    { ...reply, saleId: crate.crateTypeId },
    { ...reply, status: "unknown" },
    { ...reply, extraEmptyCrate: null },
    { ...reply, extraEmptyCrate: { ...crate, quantity: 2 } },
    { ...reply, unpaidCashChange: { ...cash, amount: 301 } },
  ]) assert.deepEqual(readIssuedCrateOwnerReceipt(bad, saleId, 12000), { kind: "unavailable" });
  assert.deepEqual(readIssuedCrateOwnerReceipt(reply, saleId, 11999), { kind: "unavailable" });
});
