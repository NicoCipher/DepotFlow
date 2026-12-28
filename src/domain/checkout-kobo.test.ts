import assert from "node:assert/strict";
import test from "node:test";
import { checkoutKoboToNaira, formatCheckoutKobo, nairaInputToKobo, readCheckoutKobo } from "./checkout-kobo.ts";

test("checkout parses, serializes and displays payment with exact kobo", () => {
  for (const [input, raw, display] of [
    ["12875", "1287500", "₦12,875"],
    ["858.33", "85833", "₦858.33"],
    ["0.01", "1", "₦0.01"],
    ["10.50", "1050", "₦10.50"],
  ]) {
    const parsed = nairaInputToKobo(input);
    assert.equal(parsed.toString(), raw);
    assert.equal(readCheckoutKobo(raw), parsed);
    assert.equal(checkoutKoboToNaira(parsed), input);
    assert.equal(formatCheckoutKobo(parsed), display);
  }
});

test("checkout never silently rounds a typed payment or accepts a malformed wire amount", () => {
  for (const input of ["858.333", "1e2", "-1", "2147483647.01", "NaN", "+1"]) {
    assert.throws(() => nairaInputToKobo(input));
  }
  for (const input of [85833, "085833", "858.33", "214748364701", null, {}]) {
    assert.throws(() => readCheckoutKobo(input));
  }
});
