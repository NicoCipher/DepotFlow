import { DepotSetupChecklist, type ChecklistDeviceDraft } from "./depot-setup-checklist";
import { physicalOpeningAction, type SetupAction } from "@/domain/depot-setup-next";
import { setupProgressKnown, type OpeningReadinessSnapshot } from "@/domain/opening-readiness";

export function ExistingSchemaSetupHome({ id, name, snapshot, recorded, deviceDraft }: {
  id: string; name: string; snapshot: OpeningReadinessSnapshot | null; recorded: boolean | null;
  deviceDraft: Omit<ChecklistDeviceDraft, "reviewHref">;
}) {
  const base = `/businesses/${id}`;
  const { configured, physicalOpening: p, customerOpening: c } = snapshot ?? {};
  const trustworthy = setupProgressKnown(snapshot);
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
  const action: SetupAction | null = !trustworthy || complete ? null :
    physicalOpeningAction(snapshot, base) ??
    (!drinks ? { kind: "choose", label: "Choose your first drink", href: drinksHref, icon: "bottle" } :
    uncataloguedEmpties ? { kind: "packaging", label: "Check drink packaging", href: `${base}/drinks/packaging`, icon: "crate" } :
    (c?.accountMismatches || c?.customersWithoutOpening) ?
      { kind: "customers", label: "Check customer balances", href: `${base}/customers`, icon: "person" } : null);
  const pendingDraft = deviceDraft.startingStockReady || (trustworthy && recorded === false && !complete)
    ? { ...deviceDraft, reviewHref: `${drinksHref}?review=1` } : undefined;
  return (
      <DepotSetupChecklist identity={{ name, progressKnown: !!deviceDraft.startingStockReady || (trustworthy && recorded !== null) }}
        action={action} deviceDraft={pendingDraft} tasks={[
        { icon: "bottle", label: "Drinks & stock", href: drinksHref,
          status: !trustworthy || p?.changedAfterOpening ? "Needs verification" : complete ? "Done" :
            drinks ? "Needs attention" : "Not started",
          summary: !trustworthy ? unavailable : complete ? "Prices and starting counts reviewed." :
            !drinks ? "Choose the drinks you sell." : "Check selling prices and count starting stock." },
        { icon: "crate", label: "Empty crates & bottles", href: `${base}/stock`,
          status: !trustworthy || uncataloguedEmpties || p?.changedAfterOpening ? "Needs verification" :
            !emptyTypes ? "Not started" : uncountedEmpties ? "Needs attention" : "Done",
          summary: !trustworthy ? unavailable : uncataloguedEmpties ? "Check returnable bottle types." :
            p?.changedAfterOpening ? "A count changed after it was first saved." :
            !emptyTypes ? "No empty crate or bottle types have been configured." :
            uncountedEmpties ? `${uncountedEmpties} types still need a physical count.` : "Physical counts saved." },
        { icon: "person", label: "Customers & balances", href: `${base}/customers`,
          status: !trustworthy ? "Needs verification" : complete ? "Done" : customers ? "Needs attention" : "Not started",
          summary: !trustworthy ? unavailable : complete ? "Customer history confirmed." :
            customers ? "Check old balances for your existing customers." : "Add existing customers, or confirm you have none in review." },
        { icon: "clipboard", label: "Review opening setup", href: reviewHref,
          status: !trustworthy || recorded === null ? "Needs verification" : complete ? "Done" : canReview ? "Needs attention" : "Not started",
          summary: !trustworthy || recorded === null ? "Review status could not be confirmed." : complete ?
            "Opening review recorded. This does not start sales." : canReview ? "Review the starting records here." :
            "Finish setting up before confirming your opening records." },
      ]} />
  );
}
