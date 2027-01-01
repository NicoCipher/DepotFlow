import { returnQuantity } from "./customer-return-history.ts";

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

// Presentation only: these facts come from a confirmed save, not live balances.
export function recordedReturnReceiptCopy({plan,agreement,crateCredit,stockPosted,version}:{
  plan:ActualReturn;agreement?:EmptyAgreement;crateCredit?:CrateReturnCredit;stockPosted:boolean;version?:2;
}){
  const counted=stockPosted&&version===2 ? ([
    [returnQuantity(plan.complete),"complete set"],
    [returnQuantity(plan.bare),"bare crate"],
    [returnQuantity(plan.loose),"loose bottle"],
  ] as const).filter(([quantity])=>quantity>0).map(([quantity,item])=>`${quantity} ${item}${quantity===1?"":"s"}`).join(" · ") : "";
  return {
    counted:counted?`${counted} recorded.`:null,
    balance:agreement?"The agreed empties balance was cleared.":plan.credits.length
      ?"Matched bottles were deducted from what this customer owed."
      :crateCredit?null:"The customer’s balance did not change.",
    crateAllocation:crateCredit?`${crateCredit.quantity} ${crateCredit.quantity===1?"crate":"crates"} applied · ${crateCredit.expectedOwed-crateCredit.quantity} still owed.`:null,
    stockAndMoney:stockPosted ? (version===2?"Returned empties added to stock. No money moved.":"Complete sets were added to empties stock by brewery. No money moved.") : "No stock or money changed.",
  };
}


// A seller can review ordinary balance conflicts and receipt-protected
// empties immediately. Accept both the old and terminal database codes
// during rollout; unknown failures still require checking the same return.
export function customerReturnFailure(error: {code:string;message?:string}): {ok:false;retry:boolean;message:string} {
  const balanceConflict = error.code==="PT409" || error.code==="40001";
  if(balanceConflict && (error.message==="Check the original deposit receipt for these bottles" ||
    error.message==="Check the original deposit receipt for these crates"))
    return {ok:false,retry:false,message:"These empties are tied to a refundable deposit. Use that sale’s deposit receipt."};
  if(balanceConflict) return {ok:false,retry:false,message:"The balance changed. Reload the customer before recording."};
  if(error.code==="22023") return {ok:false,retry:false,message:"These counts or bottle matches could not be verified. Review the return."};
  return {ok:false,retry:true,message:"Return not confirmed. Check the same return before entering it again."};
}
