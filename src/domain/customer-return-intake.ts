export const fullSetGroups = [
  { id: "NB", name: "Nigerian Breweries" },
  { id: "IB", name: "International Breweries" },
  { id: "GN", name: "Guinness" },
] as const;
export type ReturnBrewery = (typeof fullSetGroups)[number]["id"];
export type OwedBottle = { bottleType: string; quantity: number; brewery: ReturnBrewery | null };
export type ActualReturn = {
  complete: { brewery: ReturnBrewery; quantity: number }[];
  bare: { crateId: string; quantity: number }[];
  loose: { bottleType: string; quantity: number }[];
  credits: { bottleType: string; quantity: number; expectedOwed: number; fromFullSets: number; brewery: ReturnBrewery | null }[];
};
export function countInput(value: string): number {
  const raw = value.trim();
  if (!raw) return 0;
  if (!/^\d{1,4}$/.test(raw)) throw new Error("Use a whole number from 0 to 9,999.");
  return Number(raw);
}
export function planActualReturn(
  full: Partial<Record<ReturnBrewery,string>>,
  loose: Record<string,string>,
  bare: Record<string,string>,
  countedInSets: Record<string,string>,
  owed: OwedBottle[],
): ActualReturn {
  const complete = fullSetGroups.map(({id})=>({brewery:id,quantity:countInput(full[id]??"")})).filter(x=>x.quantity>0);
  const looseRows = Object.entries(loose).map(([bottleType,n])=>({bottleType,quantity:countInput(n)})).filter(x=>x.quantity>0);
  const bareRows = Object.entries(bare).map(([crateId,n])=>({crateId,quantity:countInput(n)})).filter(x=>x.quantity>0);
  if (!complete.length && !looseRows.length && !bareRows.length) throw new Error("Enter what came back first.");
  const credits = owed.map(({bottleType,quantity: expectedOwed,brewery})=>{
    const fromFullSets = countInput(countedInSets[bottleType]??"");
    const looseCount = looseRows.find(x=>x.bottleType===bottleType)?.quantity??0;
    if (fromFullSets > expectedOwed || (fromFullSets>0&&!complete.some(x=>x.brewery===brewery))) {
      throw new Error(`Check the count for ${bottleType} that you matched to a complete set.`);
    }
    return {bottleType,quantity:Math.min(expectedOwed,fromFullSets+looseCount),expectedOwed,fromFullSets,brewery};
  }).filter(x=>x.quantity>0);
  return {complete,bare:bareRows,loose:looseRows,credits};
}

export type EmptyAgreementBalance = {
  bottles: { name: string; quantity: number }[];
  crates: { id: string; name: string; pockets: number | null; quantity: number }[];
};
export type EmptyAgreement = { expected: EmptyAgreementBalance; reason: string };
export function readEmptyAgreementBalance(value: unknown): EmptyAgreementBalance | null {
  if (!value || typeof value !== "object" || !("bottles" in value) || !("crates" in value)
      || !Array.isArray(value.bottles) || !Array.isArray(value.crates)) return null;
  const validQty = (x: unknown) => typeof x === "number" && Number.isSafeInteger(x) && x > 0;
  if (!value.bottles.every(x=>x && typeof x.name==="string" && x.name.trim() && validQty(x.quantity))
      || !value.crates.every(x=>x && typeof x.id==="string" && typeof x.name==="string" && x.name.trim()
        && (x.pockets===null || validQty(x.pockets)) && validQty(x.quantity))) return null;
  if (!value.bottles.length && !value.crates.length) return null;
  return { bottles:value.bottles, crates:value.crates };
}

export type CrateReturnCredit = {crateId:string;expectedOwed:number;quantity:number};
