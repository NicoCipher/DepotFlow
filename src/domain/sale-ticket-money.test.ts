import assert from "node:assert/strict";
import test from "node:test";
import { formatSaleTicketNaira } from "./sale-ticket-money.ts";

test("sale ticket shows whole naira without comma grouping", () => {
  assert.equal(formatSaleTicketNaira(13740), "₦13740");
  assert.equal(formatSaleTicketNaira(13733.33), "₦13733");
  assert.equal(formatSaleTicketNaira(6.67), "₦7");
  assert.equal(formatSaleTicketNaira(-1000.5), "₦-1001");
  assert.equal(formatSaleTicketNaira(-0.01), "₦0");
  assert.equal(formatSaleTicketNaira(1000000000), "₦1000000000");
});
