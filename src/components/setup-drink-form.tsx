"use client";

import { useActionState } from "react";
import { addSetupDrink } from "@/app/businesses/[businessId]/drinks/actions";
export function SetupDrinkForm({
  businessId, requestId, catalogueId, version,
}: { businessId: string; requestId: string; catalogueId: string; version: number }) {
  const [state, action, pending] = useActionState(addSetupDrink, { message: "" });
  return (
    <form action={action} className="space-y-4 rounded-2xl border border-stone-200 bg-white p-4">
      <input type="hidden" name="business_id" value={businessId} />
      <input type="hidden" name="request_id" value={requestId} />
      <input type="hidden" name="catalogue_id" value={catalogueId} />
      <input type="hidden" name="reference_version" value={version} />
      <div>
        <label htmlFor="setup-full-price">Your selling price per full crate (₦)</label>
        <input id="setup-full-price" name="full_price" type="number"
          min={50} step={50} required inputMode="numeric" placeholder="10000" />
        <p className="mt-1 text-xs text-stone-600">
          Use ₦50 increments. This is a selling price, not your buying cost.
        </p>
      </div>
      <div>
        <label htmlFor="setup-bottle-price">Selling price per loose bottle (₦, optional)</label>
        <input id="setup-bottle-price" name="bottle_price" type="number"
          min={0} step={50} inputMode="numeric" placeholder="500" />
      </div>
      {state.message && <p role="alert" className="text-sm text-red-800">{state.message}</p>}
      <button className="primary min-h-12 w-full" disabled={pending}>
        {pending ? "Adding drink…" : "Add drink to this depot"}
      </button>
      <p className="text-xs leading-5 text-stone-600">
        Drinks and prices are saved for this depot only. Stock counts are recorded
        later using separately audited opening balances.
      </p>
    </form>
  );
}
