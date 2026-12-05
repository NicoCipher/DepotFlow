"use client";

import { useActionState } from "react";
import { addReferenceDrink } from "@/app/businesses/[businessId]/drinks/actions";
import { CustomerIcon } from "@/components/customer-icon";

export function DepotReferencePriceForm({
  businessId, productId, catalogueId, version, label, brewery, pockets,
}: {
  businessId: string; productId: string; catalogueId: string; version: number;
  label: string; brewery: string; pockets: number;
}) {
  const [state, action, pending] = useActionState(addReferenceDrink, { message: "" });
  return (
    <form action={action} className="space-y-4 rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4">
      <input type="hidden" name="business_id" value={businessId} />
      <input type="hidden" name="product_id" value={productId} />
      <input type="hidden" name="catalogue_id" value={catalogueId} />
      <input type="hidden" name="reference_version" value={version} />
      <p className="flex items-center gap-2 rounded-xl bg-[var(--surface-soft)] p-3 text-sm font-semibold">
        <CustomerIcon name="check" className="size-5 shrink-0" />
        {label} · {brewery} · {pockets} bottles per crate
      </p>
      <div>
        <label htmlFor="reference-full-price">Selling price per full crate (₦)</label>
        <input id="reference-full-price" name="full_price" className="w-full"
          type="number" min={50} step={50} max={2147483647} required inputMode="numeric" />
      </div>
      <div>
        <label htmlFor="reference-bottle-price">Selling price per loose bottle (₦, optional)</label>
        <input id="reference-bottle-price" name="bottle_price" className="w-full"
          type="number" min={0} step={50} max={2147483647} inputMode="numeric" />
      </div>
      {state.message && <p role="alert" className="text-sm text-red-700">{state.message}</p>}
      <button className="primary min-h-12 w-full" disabled={pending}>
        {pending ? "Saving…" : "Save selling price"}
      </button>
      <p className="text-xs text-[var(--review-muted)]">Count stock next. Saving a price does not start sales.</p>
    </form>
  );
}
