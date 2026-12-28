"use client";
import Link from "next/link";
import { SaleIcon } from "@/components/sale-icon";
import { useSaleDrafts } from "./sale-draft-session";

export function PausedSalesLink({
  ownerId,
  businessId,
  prominent = false,
}: {
  ownerId: string;
  businessId?: string;
  prominent?: boolean;
}) {
  const { state } = useSaleDrafts(businessId ? {kind:"depot", ownerId, businessId} : ownerId);
  const href = businessId ? `/businesses/${businessId}/sales?paused=1` : "/record-sale/paused";
  if (!state.paused.length) return null;

  if (prominent) {
    return (
      <Link
        className="flex min-h-12 items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm"
        href={href}
      >
        <span className="flex items-center gap-2 font-semibold text-amber-950">
          <SaleIcon name="pause" className="size-4 shrink-0"/> Paused sales <span className="rounded-full bg-amber-100 px-2 py-1 text-amber-950">{state.paused.length}</span>
        </span>
        <span className="font-bold text-amber-950">Resume →</span>
      </Link>
    );
  }

  return (
    <Link className="quiet-link block" href={href}>
      Paused sales · {state.paused.length}
    </Link>
  );
}
