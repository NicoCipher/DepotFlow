import test from "node:test";
import assert from "node:assert/strict";
import { physicalOpeningAction, resolveSetupHero, type SetupAction } from "./depot-setup-next.ts";
import type { OpeningReadinessSnapshot } from "./opening-readiness.ts";

const base = "/businesses/a";
function fixture(drinks: number, crates: number, bottles: number, blocked = 0, changed = 0) {
  return {
    configured: { activeCustomers: 0, activeDrinks: 1, crateTypes: 1, returnableBottleTypes: 1 },
    physicalOpening: { missingDrinks: drinks, missingCrates: crates, missingBottleTypes: bottles,
      unconfiguredReturnables: blocked, changedAfterOpening: changed },
    customerOpening: { customersWithoutOpening: 0, accountMismatches: 0 },
  } as OpeningReadinessSnapshot;
}
const choose: SetupAction = { kind: "choose", icon: "bottle", label: "Choose", href: base + "/drinks/catalogue" };
test("drinks lead and empties follow only after no drink count is missing", () => {
  assert.equal(physicalOpeningAction(fixture(1, 1, 1), base)?.kind, "drinks");
  assert.equal(physicalOpeningAction(fixture(0, 1, 1), base)?.kind, "empties");
  assert.equal(physicalOpeningAction(fixture(0, 0, 0), base), null);
});
test("the starting count is not advertised when readiness or packaging is unknown", () => {
  assert.equal(physicalOpeningAction(null, base), null);
  assert.equal(physicalOpeningAction(fixture(1, 0, 0, 1), base), null);
  assert.equal(physicalOpeningAction(fixture(1, 0, 0, 0, 1), base), null);
});
test("saved choices do not displace live drink counting, and do not skip to empties", () => {
  assert.equal(resolveSetupHero(physicalOpeningAction(fixture(1, 1, 0), base), true, false).mode, "stock");
  const empties = physicalOpeningAction(fixture(0, 1, 1), base);
  assert.equal(resolveSetupHero(empties, true, true).mode, "setup-drinks");
  assert.equal(resolveSetupHero(empties, true, false).mode, "blocked");
  assert.equal(resolveSetupHero(empties, false, false).mode, "action");
  assert.equal(resolveSetupHero(choose, true, false).mode, "blocked");
  assert.equal(resolveSetupHero(choose, false, false).mode, "action");
});
