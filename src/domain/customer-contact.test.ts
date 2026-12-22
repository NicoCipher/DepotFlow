import assert from "node:assert/strict";
import { test } from "node:test";
import { readCustomerContact } from "./customer-contact.ts";

test("contact import keeps the chosen name and distinct valid customer numbers", () => {
  assert.deepEqual(readCustomerContact({
    name: [" ", " Ada Okafor "],
    tel: ["08012345678", "+234 (801) 234-5678", "08123456789", "n/a"],
  }), { name: "Ada Okafor", phones: ["+2348012345678", "+2348123456789"] });
});

test("partial contact data leaves the missing field available for manual entry", () => {
  assert.deepEqual(readCustomerContact({ name: ["Ada"] }), { name: "Ada", phones: [] });
  assert.deepEqual(readCustomerContact({ tel: ["08012345678"] }), { name: "", phones: ["+2348012345678"] });
  assert.equal(readCustomerContact({ name: [""], tel: ["x"] }), null);
  assert.equal(readCustomerContact(), null);
});
