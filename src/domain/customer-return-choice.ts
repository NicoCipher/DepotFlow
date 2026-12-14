import { planActualReturn, type ActualReturn, type OwedBottle, type ReturnBrewery } from "./customer-return-intake.ts";

type Counts = {
  full: Partial<Record<ReturnBrewery, string>>;
  loose: Record<string, string>;
  bare: Record<string, string>;
};
type IntakeChoice =
  | { kind: "stock_only"; counts: Counts }
  | { kind: "recorded_debt"; counts: Counts; snapshot: OwedBottle[] | null; matchedInSets: Record<string, string> }
  | { kind: "deposit" };
type ChosenReturn =
  | { kind: "use_deposit_receipt" }
  | { kind: "recorded_debt" | "stock_only"; intake: ActualReturn };

export function planChosenReturn(choice: IntakeChoice): ChosenReturn {
  // Deposit returns already have receipt-specific rules. Never send them to normal intake.
  if (choice.kind === "deposit") return { kind: "use_deposit_receipt" };
  const {full, loose, bare} = choice.counts;
  const requireFullMovement = (intake: ActualReturn) => {
    if (intake.bare.length || intake.loose.length) throw new Error("Stock posting isn’t verified for bare crates or loose bottles yet.");
    return intake;
  };
  if (choice.kind === "stock_only") {
    const intake = requireFullMovement(planActualReturn(full, loose, bare, {}, []));
    // The current full-set movement does not prove a stock movement for leftovers.
    // Refuse the whole mixed return instead of silently recording a partial movement.
    return {kind: choice.kind, intake};
  }
  if (!choice.snapshot?.some(row => row.quantity > 0)) {
    throw new Error("No recorded bottle debt was verified. Use Add to stock only if appropriate.");
  }
  const intake = requireFullMovement(planActualReturn(full, loose, bare, choice.matchedInSets, choice.snapshot));
  if (!intake.credits.length) {
    throw new Error("Nothing matches the recorded bottle debt. Check what came back before continuing.");
  }
  return {kind: choice.kind, intake};
}
