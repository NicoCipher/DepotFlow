import { isUuid } from "./ids.ts";
import type { SetupAction } from "./depot-setup-next.ts";

export type PrepriceOpening = {
  catalogueId: string; pockets: number; step: "drink" | "empties" | "price" | "packaging";
  fullCrates?: number; looseBottles?: number; emptyCrates?: number | null; emptyBottles?: number | null;
};

export function parsePrepriceOpening(raw: unknown): PrepriceOpening | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Partial<PrepriceOpening>;
  if (typeof o.catalogueId !== "string" || !isUuid(o.catalogueId) || o.pockets !== 12 ||
      !["drink", "empties", "price", "packaging"].includes(o.step ?? "")) return null;
  const quantity = (x: unknown) => typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= 2147483647;
  if (o.step !== "drink" && (!quantity(o.fullCrates) || !quantity(o.looseBottles))) return null;
  if (o.step === "price" && (!quantity(o.emptyCrates) || !quantity(o.emptyBottles))) return null;
  return o as PrepriceOpening;
}

export function prepriceAction(opening: PrepriceOpening, base: string): SetupAction | null {
  const href = `${base}/drinks/opening-count`;
  switch (opening.step) {
    case "drink": return { kind: "drinks", label: "Count drinks", icon: "bottle", href,
      description: "Start with Goldberg. Count full crates and loose bottles before setting any price." };
    case "empties": return { kind: "empties", label: "Count empties", icon: "crate", href,
      description: "Drink count saved. Now count the empty crates and bottles at your depot." };
    case "price": return { kind: "pricing", label: "Set selling price", icon: "money", href,
      description: "Drink and empties counts saved. Set Goldberg’s selling price to finish this opening entry." };
    case "packaging": return { kind: "packaging", label: "See saved counts", icon: "attention", href,
      description: "Your counts are saved. DepotFlow needs to recheck the packaging before you continue." };
  }
}
