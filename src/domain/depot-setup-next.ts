import { setupNeedsPhysicalCount, type OpeningReadinessSnapshot } from "./opening-readiness.ts";
import type { CustomerIconName } from "../components/customer-icon";

export type SetupAction = {
  kind: "choose" | "drinks" | "empties" | "packaging" | "customers" | "pricing";
  label: string; href: string; icon: CustomerIconName; description?: string;
};

export function physicalOpeningAction(snapshot: OpeningReadinessSnapshot | null, base: string): SetupAction | null {
  if (!snapshot || !setupNeedsPhysicalCount(snapshot) || snapshot.physicalOpening.changedAfterOpening > 0) return null;
  return snapshot.physicalOpening.missingDrinks > 0
    ? { kind: "drinks", icon: "bottle", label: "Count drinks", href: `${base}/stock`,
        description: "Enter the full crates and loose bottles you have on hand." }
    : { kind: "empties", icon: "crate", label: "Count empties", href: `${base}/stock`,
        description: "Count the empty crates and bottles physically at the depot." };
}

export function resolveSetupHero(action: SetupAction | null | undefined, savedChoices: boolean, canSetUp: boolean) {
  if (action?.kind === "drinks") return { ...action, mode: "stock" as const };
  if (savedChoices && (!action || action.kind === "choose" || action.kind === "empties")) {
    if (!canSetUp) return { mode: "blocked" as const };
    return { mode: "setup-drinks" as const, kind: "choose" as const, label: "Continue drink setup", icon: "bottle" as const, href: "",
      description: "Finish setting up your selected drinks before moving on to empties." };
  }
  if (action) return { ...action, mode: "action" as const };
  return { mode: "none" as const };
}
