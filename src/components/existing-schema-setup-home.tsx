import { DepotSetupChecklist, type ChecklistDeviceDraft } from "./depot-setup-checklist";
import type { OpeningReadinessSnapshot } from "@/domain/opening-readiness";

export function ExistingSchemaSetupHome({ id, name, snapshot, recorded, deviceDraft }: {
  id: string; name: string; snapshot: OpeningReadinessSnapshot | null; recorded: boolean | null;
  deviceDraft: Omit<ChecklistDeviceDraft, "reviewHref">;
}) {
  const base = `/businesses/${id}`;
  const { configured, physicalOpening: p, customerOpening: c } = snapshot ?? {};
  const count = (v: unknown): v is number =>
    typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  const trustworthy = count(configured?.activeCustomers) && count(configured?.activeDrinks) &&
    count(configured?.returnableBottleTypes) && count(configured?.crateTypes) &&
    count(p?.missingDrinks) && count(p?.missingCrates) && count(p?.missingBottleTypes) &&
    count(p?.changedAfterOpening) && count(p?.unconfiguredReturnables) &&
    count(c?.customersWithoutOpening) && count(c?.accountMismatches);
  const complete = trustworthy && recorded === true && snapshot?.technicalChecklistComplete === true;
  const customers = configured?.activeCustomers ?? 0;
  const emptyTypes = (configured?.crateTypes ?? 0) + (configured?.returnableBottleTypes ?? 0);
  const uncataloguedEmpties = p?.unconfiguredReturnables ?? 0;
  const uncountedEmpties = (p?.missingCrates ?? 0) + (p?.missingBottleTypes ?? 0);
  const drinks = configured?.activeDrinks ?? 0;
  const unavailable = "Couldn’t verify progress. Open this section to check.";
  const drinksHref = `${base}/drinks/catalogue`;
  const reviewHref = `${base}/opening`;
  const canReview = trustworthy && snapshot?.technicalChecklistComplete === true && recorded === false;
  const action = !trustworthy || complete ? null :
    canReview ? { label: "Check starting records", href: reviewHref } :
    !drinks ? { label: "Choose your first drink", href: drinksHref } :
    uncataloguedEmpties ? { label: "Check drink packaging", href: `${base}/drinks/packaging` } :
    (p?.missingDrinks || uncountedEmpties) ? { label: "Count what’s on hand", href: `${base}/stock` } :
    (c?.accountMismatches || c?.customersWithoutOpening) ?
      { label: "Check customer balances", href: `${base}/customers` } : null;
  // The browser-only draft decorates the first-drink step, never replaces a
  // server-derived pricing/count/review action or a verification state.
  const pendingDraft = trustworthy && recorded === false && !drinks && !canReview
    ? { ...deviceDraft, reviewHref: `${drinksHref}?review=1` } : undefined;
  return (
      <DepotSetupChecklist identity={{ name, progressKnown: trustworthy && recorded !== null }}
        action={action} deviceDraft={pendingDraft} tasks={[
        { icon: "person", label: "Customers & balances", href: `${base}/customers`,
          status: !trustworthy ? "Needs verification" : complete ? "Done" : customers ? "Needs attention" : "Not started",
          summary: !trustworthy ? unavailable : complete ? "Customer history confirmed." :
            customers ? "Check old balances for your existing customers." : "Add existing customers, or confirm you have none in review." },
        { icon: "crate", label: "Empty crates & bottles", href: `${base}/stock`,
          status: !trustworthy || uncataloguedEmpties || p?.changedAfterOpening ? "Needs verification" :
            !emptyTypes ? "Not started" : uncountedEmpties ? "Needs attention" : "Done",
          summary: !trustworthy ? unavailable : uncataloguedEmpties ? "Check returnable bottle types." :
            p?.changedAfterOpening ? "A count changed after it was first saved." :
            !emptyTypes ? "No empty crate or bottle types have been configured." :
            uncountedEmpties ? `${uncountedEmpties} types still need a physical count.` : "Physical counts saved." },
        { icon: "bottle", label: "Drinks & stock", href: drinksHref,
          status: !trustworthy || p?.changedAfterOpening ? "Needs verification" : complete ? "Done" :
            drinks ? "Needs attention" : "Not started",
          summary: !trustworthy ? unavailable : complete ? "Prices and starting counts reviewed." :
            !drinks ? "Choose the drinks you sell." : "Check selling prices and count starting stock." },
        { icon: "clipboard", label: "Review opening setup", href: reviewHref,
          status: !trustworthy || recorded === null ? "Needs verification" : complete ? "Done" : canReview ? "Needs attention" : "Not started",
          summary: !trustworthy || recorded === null ? "Review status could not be confirmed." : complete ?
            "Opening review recorded. This does not start sales." : canReview ? "Review the starting records here." :
            "Finish setting up before confirming your opening records." },
      ]} />
  );
}
