import { isConfiguredPackingCombinedDepositsDepot } from "./packing-account-access.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { packingAccountRpc, isConfiguredPackingSalesDepot } from "./packing-account-access.ts";

const depot = "a7300000-0000-4000-9000-000000000001";
const another = "a7300000-0000-4000-9000-000000000002";

test("unselected depots take the ordinary path without any packing call", () => {
  for (const configured of [undefined, "", "*", "1", true, another, `${another},${depot}`]) {
    assert.equal(packingAccountRpc(depot, configured, false), null);
  }
});
test("the exact server-configured depot always uses the independently scoped read", () => {
  assert.equal(packingAccountRpc(depot, depot.toUpperCase(), false), "owner_read_registered_packing_account");
  assert.equal(packingAccountRpc(depot, depot, true), "owner_read_registered_packing_account");
  assert.equal(packingAccountRpc(another, depot, false), null);
});
test("synthetic rehearsal remains a separate opt-in path", () => {
  assert.equal(packingAccountRpc(depot, undefined, true), "owner_packing_account_summary");
});

test("normal issuance requires both exact server scopes while recovery stays independent",()=>{
  assert.equal(isConfiguredPackingSalesDepot(depot,depot,depot.toUpperCase()),true);
  for (const value of [undefined, null, "", "1", "*", true, another, `${depot},${another}`]) {
    assert.equal(isConfiguredPackingSalesDepot(depot,value,depot),false);
    assert.equal(isConfiguredPackingSalesDepot(depot,depot,value),false);
    assert.equal(packingAccountRpc(depot,depot,false),"owner_read_registered_packing_account");
  }
  assert.equal(isConfiguredPackingSalesDepot(another,depot,depot),false);
});


test("two deposits require the independently named exact registered depot",()=>{
 const own="a7300000-0000-4000-9000-000000000001";
 const other="a7300000-0000-4000-9000-000000000002";
 const allowed=(account:unknown,issuance:unknown,combined:unknown)=>
  isConfiguredPackingCombinedDepositsDepot(own,account,issuance,combined);
 assert.equal(allowed(own,own,own),true);
 assert.equal(allowed(own,own,undefined),false);
 assert.equal(allowed(own,own,other),false);
 assert.equal(allowed(own,other,own),false);
 assert.equal(allowed(other,own,own),false);
});
