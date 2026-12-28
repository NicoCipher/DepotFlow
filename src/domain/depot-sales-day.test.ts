import assert from "node:assert/strict";
import test from "node:test";
import { summarizeDepotSalesDay } from "./depot-sales-day.ts";
const whole = {business_id: "walnik-test", total_amount: 9500, paid_amount: 9500};
const kobo = {business_id: "walnik-test", total_amount: "11158.33", paid_amount: 10000};

test("Home totals include whole-naira and kobo sales together without rounding a row", () => {
  assert.deepEqual(summarizeDepotSalesDay("walnik-test", [whole,kobo], 2),
    {count: 2, value: 20658.33, paid: 19500});
  const tiny = {...whole, total_amount: 0.1, paid_amount: "0.09"};
  assert.deepEqual(summarizeDepotSalesDay("walnik-test", [tiny,tiny,tiny], 3),
    {count: 3, value: 0.3, paid: 0.27});
});

test("Home still refuses a partial, foreign, or financially invalid day", () => {
  assert.equal(summarizeDepotSalesDay("walnik-test", [whole,kobo], 3),null);
  assert.equal(summarizeDepotSalesDay("walnik-test", [whole,{...kobo,business_id:"other"}], 2),null);
  assert.equal(summarizeDepotSalesDay("walnik-test", [whole,{...kobo,business_id:null}], 2),null);
  assert.equal(summarizeDepotSalesDay("walnik-test", [whole,{...kobo,paid_amount:"11158.34"}], 2),null);
  assert.equal(summarizeDepotSalesDay("walnik-test", [whole,{...kobo,total_amount:"11158.333"}], 2),null);
  assert.deepEqual(summarizeDepotSalesDay("walnik-test", [], 0), {count:0,value:0,paid:0});
});
