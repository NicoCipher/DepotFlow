import assert from "node:assert/strict";
import { test } from "node:test";
import { receiptReturnDepotId, safeSignInReturnPath } from "./auth-navigation.ts";

test("sign-in return path allows only known internal sale pages", () => {
  assert.equal(safeSignInReturnPath("/record-sale"), "/record-sale");
  assert.equal(safeSignInReturnPath("/businesses"), "/businesses");
  assert.equal(
    safeSignInReturnPath("/record-sale/paused"),
    "/record-sale/paused",
  );
});

test("sign-in return path rejects external and unexpected destinations", () => {
  for (const value of [
    "https://example.com",
    "//example.com",
    "/customers",
    "/record-sale?x=1",
    "",
    null,
  ])
    assert.equal(safeSignInReturnPath(value), "/");
});

test("sign-in resumes only the exact depot receipt route", () => {
  const depot = "a7300000-0000-4000-9000-000000000001";
  const sale = "a7300000-0000-4000-9000-000000000042";
  const receipt = `/businesses/${depot}/sales/${sale}/receipt`;
  assert.equal(receiptReturnDepotId(receipt), depot);
  assert.equal(safeSignInReturnPath(receipt), receipt);
  for (const bogus of [
    receipt + "?x=1", receipt + "#extra", receipt + "/", receipt + "\n",
    "https://example.test" + receipt, "/" + receipt,
    receipt.replace("/sales/", "/%2fsales/"), receipt.replace(sale, "invalid"),
    receipt.replace(depot, "invalid"), receipt.replace("/receipt", ""),
  ]) {
    assert.equal(receiptReturnDepotId(bogus), null);
    assert.equal(safeSignInReturnPath(bogus), "/");
  }
});
