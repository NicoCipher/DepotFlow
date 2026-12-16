import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptedSaleSellingMode, checkoutPricingIssue, saleLinePricingIssue } from "./sale-pricing-choice.ts";
const bottle = { crates:0, fraction:0, bottles:3 };
const crate = { crates:1, fraction:2, bottles:0 };
const mixed = { ...crate, bottles:3 };
const chosen=(choice: unknown, priceMode: unknown, quantity: unknown) => ({salePricingChoice:choice,lines:[{priceMode,confirmedPriceMode:priceMode,quantity}]});

test("old defaults and zero-value/malformed selections cannot prove explicit pricing",()=>{
  assert.equal(acceptedSaleSellingMode("Wholesale"),undefined);
  assert.match(checkoutPricingIssue({preferredSellingMode:"wholesale",lines:[{priceMode:"wholesale",quantity:crate}]},"legacy")!,/Choose Retail/);
  assert.match(checkoutPricingIssue(chosen("wholesale",undefined,crate),"legacy")!,/confirm their pricing/);
  assert.match(checkoutPricingIssue(chosen("retail","retail",{...bottle,bottles:"3"}),"legacy")!,/Check the quantities/);
});
test("legacy writer only authorizes compatible quantities, so a selected label is never ignored",()=>{
  assert.equal(checkoutPricingIssue(chosen("retail","retail",bottle),"legacy"),null);
  assert.equal(checkoutPricingIssue(chosen("wholesale","wholesale",crate),"legacy"),null);
  assert.match(checkoutPricingIssue(chosen("retail","retail",crate),"legacy")!,/Retail uses bottles only/);
  assert.match(checkoutPricingIssue(chosen("wholesale","wholesale",mixed),"legacy")!,/cannot use wholesale prices/);
  assert.match(saleLinePricingIssue("legacy","wholesale",bottle)!,/cannot use wholesale prices/);
});
test("exact writer keeps explicitly selected wholesale loose pricing and a basket can mix valid line modes",()=>{
  assert.equal(checkoutPricingIssue(chosen("retail","wholesale",mixed),"exact"),null);
  assert.equal(checkoutPricingIssue({salePricingChoice:"wholesale",lines:[{priceMode:"retail",confirmedPriceMode:"retail",quantity:bottle},{priceMode:"wholesale",confirmedPriceMode:"wholesale",quantity:mixed}]},"exact"),null);
  assert.match(checkoutPricingIssue(chosen("retail","retail",mixed),"exact")!,/Retail uses bottles only/);
});

test("choosing Retail for the next drink does not confirm an old Wholesale line",()=>{
  const old = {priceMode:"wholesale",quantity:bottle,priceSnapshot:"old quote"};
  const confirmed = {priceMode:"retail",confirmedPriceMode:"retail",quantity:bottle};
  for (const salePricingChoice of ["retail","wholesale"]) {
    assert.equal(checkoutPricingIssue({salePricingChoice,lines:[old,confirmed]},"exact"),"Open the drinks already in this sale and confirm their pricing before continuing.");
    assert.match(checkoutPricingIssue({salePricingChoice,lines:[{...old,confirmedPriceMode:"retail"}]},"exact")!,/confirm their pricing/);
    assert.equal(checkoutPricingIssue({salePricingChoice,lines:[{...old,confirmedPriceMode:"wholesale"},confirmed]},"exact"),null);
  }
});
