"use client";

import { useRef } from "react";
import { SaleIcon } from "./sale-icon";

export function WholesaleBottleCounter({
  count, canAdd, onChange,
}: {
  count: number;
  canAdd: boolean;
  onChange: (delta: -1 | 1) => void;
}) {
  const add = useRef<HTMLButtonElement>(null);
  const control = "grid min-h-11 min-w-11 place-items-center rounded-lg text-emerald-950 hover:bg-[var(--secondary-hover)] disabled:opacity-40";
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 border-t border-[var(--rule)] pt-0.5"
      role="group" aria-label="Bottles added at wholesale price">
      <span className="text-xs font-medium text-stone-600">At wholesale price</span>
      <div className="flex items-center">
        {count > 0 && (
          <>
            <button type="button" aria-label="Remove one wholesale bottle" className={control}
              onClick={() => {
                if (count === 1) add.current?.focus();
                onChange(-1);
              }}>
              <span className="text-lg leading-none" aria-hidden="true">−</span>
            </button>
            <output className="min-w-6 text-center text-sm font-bold tabular-nums text-emerald-950" aria-label="Extra bottles">{count}</output>
          </>
        )}
        <button type="button" ref={add} aria-label="Add one wholesale bottle" disabled={!canAdd}
          className={count > 0 ? control : "flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-bold text-emerald-950 hover:bg-[var(--secondary-hover)] disabled:opacity-40"}
          onClick={() => onChange(1)}>
          <SaleIcon name="plus" className="size-4" />
          {count === 0 && <span>Add bottle</span>}
        </button>
      </div>
    </div>
  );
}
