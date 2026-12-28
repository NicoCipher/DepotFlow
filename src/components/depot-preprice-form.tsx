"use client";
import { useActionState, useState } from "react";
import { saveOpeningBeforePrice } from "@/app/businesses/[businessId]/drinks/opening-count/actions";
import { parseOpeningQuantity, isValidDrinkOpeningQuantity } from "@/domain/opening-physical-count";
import type { PrepriceOpening } from "@/domain/depot-preprice";

export function DepotPrepriceForm({ businessId, opening }: { businessId: string; opening: PrepriceOpening }) {
  const [state, action, pending] = useActionState(saveOpeningBeforePrice, { message: "" });
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const { step, catalogueId, pockets } = opening;
  const price = step === "price";
  const drink = step === "drink";
  const countA = parseOpeningQuantity(a), countB = parseOpeningQuantity(b);
  const total = drink && countA !== null && countB !== null &&
    isValidDrinkOpeningQuantity(countA, countB, pockets) ? countA * pockets + countB : null;
  const valid = drink ? total !== null : price ? countA !== null && countA >= 50 &&
    countA % 50 === 0 && (!b || (countB !== null && countB % 50 === 0)) :
    countA !== null && countB !== null;
  return (
    <form action={action} className="space-y-4 rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4">
      <input type="hidden" name="business" value={businessId} />
      <input type="hidden" name="catalogue" value={catalogueId} />
      <input type="hidden" name="step" value={step} />
      <div>
        <label htmlFor="preprice-first">{drink ? "Full crates" : price ? "Selling price per full crate (₦)" : "Empty crates"}</label>
        <input id="preprice-first" name="first" inputMode="numeric" type="number" required
          min={price ? 50 : 0} max={2147483647} step={price ? 50 : 1} className="w-full"
          onChange={(e) => setA(e.target.value)} />
      </div>
      <div>
        <label htmlFor="preprice-second">{drink ? "Loose bottles" : price ? "Selling price per bottle (₦, optional)" : "Empty Goldberg bottles"}</label>
        <input id="preprice-second" name="second" inputMode="numeric" type="number" required={!price}
          min={0} max={2147483647} step={price ? 50 : 1} className="w-full"
          onChange={(e) => setB(e.target.value)} />
      </div>
      {!price && <p className="text-sm text-[var(--review-muted)]">Use zero only if you checked and found none.</p>}
      {drink && <output aria-live="polite" className="block text-sm font-semibold">
        {total !== null ? `Total: ${total.toLocaleString("en-NG")} bottles` :
          countA !== null && countB !== null ? "This count is too large to save." : "Enter both counts to see the total."}
      </output>}
      {state.message && <p role="alert" className="text-sm text-red-700">{state.message}</p>}
      <button className="primary min-h-12 w-full" disabled={pending || !valid}>
        {pending ? "Saving…" : drink ? "Save drink count" : price ? "Save selling price" : "Save empties"}
      </button>
    </form>
  );
}
