import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyCrateAccessIssue, emptyCrateQuantity, emptyCrateCountPreview, emptyCrateSaveError, emptyCrateHistoryPath } from "./empty-crates.ts";

test("empty crate saves explain changed counts and hide unknown database errors", () => {
  assert.match(emptyCrateSaveError("22023", "Empty crates changed. Review the count again.").message, /changed since/);
  assert.equal(emptyCrateSaveError("22023", "Empty crates changed. Review the count again.").retryable, false);
  assert.equal(emptyCrateSaveError("22023", "This count form has already been used.").checkHistory, true);
  assert.equal(emptyCrateSaveError("22023", "This count form has already been used.").retryable, false);
  assert.equal(emptyCrateSaveError("PGRST000", "private.empty_crate_stock").retryable, true);
  assert.doesNotMatch(emptyCrateSaveError("22023", "private.empty_crate_stock").message, /private|empty_crate_stock/);
});

test("empty crate counts distinguish a missing session, denied owner access and an unverified check", () => {
  const base = { user: null, allowed: false, authError: null, ownerError: null };
  assert.equal(emptyCrateAccessIssue(base), "session");
  assert.equal(emptyCrateAccessIssue({ ...base, authError: { name: "AuthSessionMissingError", status: 400 } }), "session");
  assert.equal(emptyCrateAccessIssue({ ...base, authError: { name: "AuthApiError", code: "session_not_found" } }), "session");
  assert.equal(emptyCrateAccessIssue({ ...base, authError: { name: "AuthRetryableFetchError", status: 503 } }), "unverified");
  assert.equal(emptyCrateAccessIssue({ ...base, user: {}, ownerError: { code: "PGRST000" } }), "unverified");
  assert.equal(emptyCrateAccessIssue({ ...base, user: {} }), "denied");
  assert.equal(emptyCrateAccessIssue({ ...base, user: {}, ownerError: { code: "42501" } }), "denied");
  assert.equal(emptyCrateAccessIssue({ ...base, user: {}, allowed: true }), null);
  for (const code of ["42501", "403"]) {
    const denied = emptyCrateSaveError(code);
    assert.match(denied.message, /does not have permission/);
    assert.doesNotMatch(denied.message, /session has expired|sign in/i);
    assert.equal(denied.accessDenied, true);
    assert.equal(denied.checkHistory, undefined);
    assert.equal(denied.retryable, false);
  }
});

test("uncertain and expired count saves distinguish same-tab retry from starting over", () => {
  const unconfirmed = emptyCrateSaveError();
  assert.match(unconfirmed.message, /Keep this tab open/);
  assert.match(unconfirmed.message, /refreshed or closed it, check empty crate history/);
  assert.equal(unconfirmed.checkHistory, true);
  assert.equal(unconfirmed.retryable, true);
  for (const code of ["401", "PGRST301"]) {
    const expired = emptyCrateSaveError(code);
    assert.match(expired.message, /Your session has expired.*Keep this count tab open.*new tab.*same count/);
    assert.equal(expired.checkHistory, true);
    assert.equal(expired.retryable, true);
  }
});

test("unrecorded empty crates stay distinct from confirmed zero", () => {
  assert.equal(emptyCrateQuantity(null), "Not recorded");
  assert.equal(emptyCrateQuantity(0), "0 crates");
  assert.equal(emptyCrateQuantity(1), "1 crate");
  assert.equal(emptyCrateQuantity(13), "13 crates");
});
test("initial, positive and zero empty-crate counts are replacement totals", () => {
  assert.deepEqual(emptyCrateCountPreview("13", "2026-09-01", null), {
    quantity: 13,
    businessDate: "2026-09-01",
    previousQuantity: null,
  });
  assert.equal(emptyCrateCountPreview(" 5 ", "2026-09-01", 13).quantity, 5);
  assert.equal(emptyCrateCountPreview("0", "2026-09-01", 13).quantity, 0);
  assert.equal(
    emptyCrateCountPreview("2147483647", "2026-09-01", 0).quantity,
    2147483647,
  );
});
test("empty-crate count rejects invalid, negative, fractional and overflowing quantities", () => {
  for (const value of [
    "",
    "-1",
    "1.5",
    "NaN",
    "Infinity",
    "1e2",
    "2147483648",
    "1 crate",
  ])
    assert.throws(
      () => emptyCrateCountPreview(value, "2026-09-01", null),
      /whole number/,
    );
  for (const value of [-1, 1.5, NaN, Infinity, 2147483648])
    assert.throws(() => emptyCrateQuantity(value));
});
test("empty-crate count requires a real explicit business date", () => {
  for (const date of [
    "",
    "2026-02-29",
    "2026-04-31",
    "2026-13-01",
    "0000-01-01",
    "2026-1-1",
  ])
    assert.throws(
      () => emptyCrateCountPreview("1", date, null),
      /business date/,
    );
  assert.equal(
    emptyCrateCountPreview("1", "2024-02-29", 0).businessDate,
    "2024-02-29",
  );
});

test("count recovery opens only empties activity on the reviewed business date", () => {
  assert.equal(emptyCrateHistoryPath("2026-09-01"), "/activity?type=empties&from=2026-09-01&to=2026-09-01");
});
