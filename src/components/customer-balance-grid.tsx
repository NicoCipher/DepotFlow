"use client";

import { useId, useState, type ReactNode } from "react";
import { CustomerIcon } from "@/components/customer-icon";

type BalanceKind = "money" | "crate" | "bottle";
type DirectionTone = "receivable" | "payable" | "neutral";
type BalanceTile = { label: string; icon: BalanceKind; value: string | number; highlight?: boolean; tone?: DirectionTone; note?: string };

export function CustomerBalanceGrid({ tiles, breakdown, oneLine }: {
  tiles: BalanceTile[];
  breakdown?: Partial<Record<BalanceKind, ReactNode>>;
  oneLine: boolean;
}) {
  const [active, setActive] = useState<BalanceKind | null>(null);
  const id = useId();
  const panel = active ? breakdown?.[active] : null;
  const activeTile = active ? tiles.find(tile => tile.icon === active) : undefined;

  return <>
    <div className={`grid gap-2 ${tiles.length > 1 ? "grid-cols-2 sm:grid-cols-3" : ""}`}>
      {tiles.map((tile, i) => {
        const detail = breakdown?.[tile.icon];
        const isOpen = active === tile.icon && Boolean(detail);
        const tone = tile.tone ?? (tile.highlight ? "due" : "neutral");
        const shell = `customer-account-balance min-w-0 rounded-xl border px-3 py-2.5 ${i === 0 && tiles.length > 1 ? "col-span-2 sm:col-span-1" : ""} ${oneLine ? "flex flex-wrap items-center justify-between gap-x-3 gap-y-1" : "flex flex-col items-start"}`;
        const body = <>
          <span data-balance-label className={`flex min-w-0 items-start gap-1.5 text-left text-sm font-semibold ${oneLine ? "flex-1" : "w-full"}`}>
            <CustomerIcon name={tile.icon} className="mt-0.5 size-4 shrink-0"/>
            <span className="min-w-0 flex-1">{tile.label}</span>
            {detail && <CustomerIcon name="chevron" className={`mt-0.5 size-3.5 shrink-0 ${isOpen ? "rotate-90" : ""}`}/>}
          </span>
          <span className={`max-w-full wrap-break-word font-bold tracking-tight tabular-nums ${oneLine ? "text-xl" : "mt-1 text-2xl sm:text-3xl"}`}>{tile.value}</span>
          {tile.note && <span className="mt-1 text-xs font-medium text-[var(--review-muted)]">{tile.note}</span>}
        </>;
        return detail ? <button key={tile.icon} type="button" className={`${shell} cursor-pointer text-left`}
          data-balance-tone={tone} aria-expanded={isOpen} aria-controls={id} id={id+"-"+tile.icon}
          onClick={() => setActive(current => current === tile.icon ? null : tile.icon)}>{body}</button>
          : <div key={tile.icon} className={shell} data-balance-tone={tone}>{body}</div>;
      })}
    </div>
    <div id={id} role={panel ? "region" : undefined}
      aria-label={panel && activeTile ? `${activeTile.label} breakdown` : undefined}
      hidden={!panel} className="mt-2 min-w-0 space-y-2 overflow-hidden rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-3 py-2 text-sm">
      {panel}
    </div>
  </>;
}
