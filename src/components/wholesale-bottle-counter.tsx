"use client";

import { useRef } from "react";
import { SaleIcon } from "./sale-icon";

export function WholesaleBottleCounter({
  count, canAdd, onChange, retail = false,
}: {
  count: number;
  retail?: boolean;
  canAdd: boolean;
  onChange: (delta: -1 | 1) => void;
}) {
  const add = useRef<HTMLButtonElement>(null);
  const control = "grid size-11 shrink-0 place-items-center text-foreground transition-colors hover:bg-[var(--secondary-hover)] focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current disabled:opacity-35";
  return (
    <div role="group" aria-label={retail?"Bottles added at retail price":"Bottles added at wholesale price"}
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-[var(--rule)] pt-2">
      <div className="min-w-0">
        <p className="text-sm font-semibold leading-5 text-foreground">Extra bottles</p>
        <p className="text-xs leading-4 text-[var(--review-muted)]">{retail?"Retail price":"Wholesale price"}</p>
      </div>
      <div className="flex shrink-0 items-center rounded-xl border border-[var(--rule)] bg-[var(--surface-soft)]">
        <button type="button" aria-label={retail?"Remove one retail bottle":"Remove one wholesale bottle"} disabled={count === 0}
          className={control + " rounded-l-xl"}
          onClick={() => {
            if (count === 1) add.current?.focus();
            onChange(-1);
          }}>
          <span className="text-lg leading-none" aria-hidden="true">−</span>
        </button>
        <output className="min-w-8 px-1 text-center text-sm font-bold tabular-nums text-foreground"
          aria-label="Extra bottles">{count}</output>
        <button type="button" ref={add} aria-label={retail?"Add one retail bottle":"Add one wholesale bottle"} disabled={!canAdd}
          className={control + " rounded-r-xl"}
          onClick={() => onChange(1)}>
          <SaleIcon name="plus" className="size-4" />
        </button>
      </div>
    </div>
  );
}
