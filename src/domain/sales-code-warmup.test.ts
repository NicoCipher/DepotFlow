import { test } from "node:test";
import assert from "node:assert/strict";
import { mayWarmSalesCode } from "./sales-code-warmup.ts";

test("Sales warm-up is only for visible eligible mobile Home on a known fast connection", () => {
  const eligible = { allowed: true, visible: true, mobile: true, connection: {saveData:false,effectiveType:"4g",downlink:4} };
  assert.equal(mayWarmSalesCode(eligible),true);
  for (const change of [
    {allowed:false}, {visible:false}, {mobile:false}, {connection:undefined},
    {connection:{saveData:true,effectiveType:"4g",downlink:4}},
    {connection:{saveData:false,effectiveType:"3g",downlink:4}},
    {connection:{saveData:false,effectiveType:"4g",downlink:1}},
    {connection:{effectiveType:"4g",downlink:4}},
  ]) assert.equal(mayWarmSalesCode({...eligible,...change}),false);
});
