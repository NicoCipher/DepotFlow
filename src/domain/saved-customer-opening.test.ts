import assert from "node:assert/strict";
import { test } from "node:test";
import { readSavedOpeningEmpties } from "./saved-customer-opening.ts";
const crate = { type: "a7300000-0000-4000-9000-000000000031", name: "Warehouse crate as recorded", quantity: 2 };
const bottle = { type: "NB empty bottle", name: "NB empty bottle", quantity: 7 };

test("retains exact recorded labels and counts, without folding crate and bottle types together", () => {
  assert.deepEqual(readSavedOpeningEmpties([crate], "crate"), [crate]);
  assert.deepEqual(readSavedOpeningEmpties([bottle], "bottle"), [bottle]);
  assert.equal(readSavedOpeningEmpties([bottle], "crate"), null);
});

test("an explicitly empty opening is not a missing or malformed record", () => {
  assert.deepEqual(readSavedOpeningEmpties([], "crate"), []);
  for (const input of [null, {}, [null], [crate, {...crate, type: crate.type.toUpperCase()}],
    [{...crate, name: ""}], [{...crate, quantity: "2"}], [{...crate, quantity: 0}],
    [{...crate, quantity: 2.1}], [{...crate, quantity: 2_147_483_648}]]) {
    assert.equal(readSavedOpeningEmpties(input, "crate"), null);
  }
});
