"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { depotHomeAttentionStatus } from "@/domain/depot-home-attention-status";
import { depotStockLinks } from "@/domain/depot-stock-links";
import { useSaleDrafts } from "./sale-draft-session";

type Icon = "bell" | "tag" | "pause" | "people" | "empties" | "warning" | "box" | "count" | "settings" | "arrow" | "chevron";
export type HomeAttentionTask = {
  id: string; icon: Icon; title: string; action: string; note: string; href: string; amount?: number;
};

function IconMark({ name, size = 18 }: { name: Icon; size?: number }) {
  const marks: Record<Icon, ReactNode> = {
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-2 8-2 8h16s-2-1-2-8M10 20a2 2 0 0 0 4 0"/></>,
    tag: <><path d="M3 3h8l10 10-8 8L3 11V3Z"/><circle cx="7.5" cy="7.5" r="1"/></>,
    pause: <><circle cx="12" cy="12" r="9"/><path d="M10 8.5v7m4-7v7"/></>,
    people: <><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M17 6a3 3 0 0 1 0 6M18 15a5 5 0 0 1 3 5"/></>,
    empties: <path d="M9 3h6l2 4v13a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V7l2-4ZM7 10h10M9 3v4h6"/>,
    warning: <path d="m12 3 10 18H2L12 3ZM12 9v5m0 3h.01"/>,
    box: <path d="m3 7 9-4 9 4v10l-9 4-9-4V7Zm0 0 9 4 9-4M12 11v10"/>,
    count: <><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2m-7 9 2 2 5-5"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9 7 7m10 10 2.1 2.1m0-14.2L17 7M7 17l-2.1 2.1"/></>,
    arrow: <path d="M5 12h14m-5-5 5 5-5 5"/>,
    chevron: <path d="m7 10 5 5 5-5"/>,
  };
  return <svg aria-hidden="true" className="shrink-0" width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{marks[name]}</svg>;
}

export function HomeAttention({ ownerId, businessId, canResume, tasks, deferredTasks = [] }: {
  ownerId: string; businessId?: string; canResume: boolean; tasks: HomeAttentionTask[]; deferredTasks?: HomeAttentionTask[];
}) {
  const { state } = useSaleDrafts(businessId ? { kind:"depot", ownerId, businessId } : ownerId);
  const pausedCount = canResume ? state.paused.length : 0;
  const actions = [...(pausedCount ? [...tasks, {
    id:"paused", icon:"pause" as const, title:"Paused sales", action:"Resume sales",
    amount:pausedCount, note:`${pausedCount} ${pausedCount === 1 ? "sale" : "sales"} to finish`,
    href:businessId ? `/businesses/${businessId}/sales?paused=1` : "/record-sale/paused",
  }] : tasks), ...deferredTasks];
  if (!actions.length) return null;

  const first = actions[0];
  const surface = "rounded-xl border border-[var(--rule)] bg-[var(--surface)] text-[var(--foreground)]";
  const controls = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700";
  const badge = <span aria-hidden="true" className="grid min-w-5 shrink-0 place-items-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-amber-950">{actions.length}</span>;

  // Keep one primary Link in the same position in the React tree. When a
  // late advisory alert adds a second task, the existing CTA must not be
  // detached, hidden in a closed disclosure, or redirected to another task.
  const single = actions.length === 1;
  return <section aria-label="Needs attention" className={single ? undefined : `${surface} relative min-w-0`}>
    <Link href={first.href}
      aria-label={`Needs attention: ${first.title}. ${first.note}`}
      className={single
        ? `${surface} ${controls} flex min-h-12 min-w-0 items-center gap-2.5 px-3 text-sm font-semibold no-underline hover:bg-[var(--surface-soft)]`
        : `${controls} absolute right-1 top-0 z-10 inline-flex min-h-12 items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold text-emerald-800 no-underline hover:bg-[var(--surface-soft)] sm:text-sm`}>
      {single && <>
        <span className="text-amber-800"><IconMark name={first.icon}/></span>
        <span className="min-w-0 font-bold">Needs attention</span>
        {first.amount!=null && <span aria-hidden="true" className="grid min-w-5 shrink-0 place-items-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-amber-950">{first.amount}</span>}
      </>}
      <span className={single ? "ml-auto inline-flex shrink-0 items-center gap-1.5 text-xs font-bold text-emerald-800 sm:text-sm" : "inline-flex shrink-0 items-center gap-1.5"}>
        {first.action} <IconMark name="arrow" size={15}/>
      </span>
    </Link>
    {!single && <details className="group">
      <summary className={`${controls} flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-xl py-1 pl-3 pr-[7rem] text-sm [&::-webkit-details-marker]:hidden`}>
        <span className="text-amber-800"><IconMark name="bell"/></span>
        <span className="min-w-0 font-bold">Needs attention</span>{badge}
        <span className="sr-only">{actions.length} kinds of tasks</span>
        <span className="hidden shrink-0 text-[var(--review-muted)] group-open:rotate-180 min-[355px]:inline-block"><IconMark name="chevron" size={14}/></span>
      </summary>
      <ul aria-label="Tasks needing attention" className="divide-y divide-[var(--rule)] border-t border-[var(--rule)]">
        {actions.map(task => <li key={task.id}>
          <Link href={task.href}
            className={`${controls} flex min-h-12 min-w-0 items-center gap-2.5 px-3.5 py-2 text-sm no-underline hover:bg-[var(--surface-soft)]`}>
            <span className="text-amber-800"><IconMark name={task.icon} size={16}/></span>
            <span className="min-w-0 flex-1">
              <strong className="block leading-5">{task.title}</strong>
              <span className="block text-xs text-[var(--review-muted)]">{task.note}</span>
            </span>
            <span className="text-emerald-800"><IconMark name="arrow" size={15}/></span>
          </Link>
        </li>)}
      </ul>
    </details>}
  </section>;
}

// Keep the price tasks and locally stored paused sales mounted during this
// independent advisory read. Never turn an unresolved count into a zero.
export function DepotStockAttention({ ownerId, businessId, canResume, firstPriceCount, retailPriceCount, lowStock }: {
  ownerId: string; businessId: string; canResume: boolean;
  firstPriceCount: number | null; retailPriceCount: number | null;
  lowStock: Promise<number | null>;
}) {
  const [settled, setSettled] = useState<{ read: Promise<number | null>; value: number | null } | null>(null);
  useEffect(() => {
    let active = true;
    void lowStock.then(
      value => { if (active) setSettled({ read: lowStock, value }); },
      () => { if (active) setSettled({ read: lowStock, value: null }); },
    );
    return () => { active = false; };
  }, [lowStock]);
  const checking = settled?.read !== lowStock;
  const lowStockCount = settled?.read === lowStock ? settled.value : null;
  const pricesUnavailable = firstPriceCount === null || retailPriceCount === null;
  const attentionStatus = checking
    ? (pricesUnavailable
      ? "Checking low stock. Some price alerts couldn't be checked. Open Selling price to review."
      : "Checking low stock.")
    : depotHomeAttentionStatus({ firstPriceCount, retailPriceCount, lowStockCount });
  const base = `/businesses/${businessId}`;
  const tasks: HomeAttentionTask[] = [
    ...(firstPriceCount !== null && firstPriceCount > 0 ? [{ id:"prices", icon:"tag" as const, title:"Set selling prices", action:"Set prices", amount:firstPriceCount,
      note:`${firstPriceCount} ${firstPriceCount===1?"drink":"drinks"} to price`, href:depotStockLinks(base).pendingPrices }] : []),
    ...(retailPriceCount !== null && retailPriceCount > 0 ? [{ id:"retail-prices", icon:"tag" as const, title:"Missing retail bottle prices", action:"Set bottle prices", amount:retailPriceCount,
      note:`${retailPriceCount} ${retailPriceCount===1?"drink needs":"drinks need"} a bottle price`, href:`${base}/prices/manage?unit=bottle&retailPending=1` }] : []),
  ];
  const deferredTasks: HomeAttentionTask[] = lowStockCount !== null && lowStockCount > 0
    ? [{id:"low-stock", icon:"box", title:"Low stock", action:"Check low stock", amount:lowStockCount,
        note:`${lowStockCount} ${lowStockCount===1?"drink":"drinks"} at one crate or less`, href:`${base}/stock?filter=low#stock-drinks`}]
    : [];
  return <><HomeAttention ownerId={ownerId} businessId={businessId} canResume={canResume} tasks={tasks} deferredTasks={deferredTasks}/>
    {attentionStatus && <p role="status" className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm text-stone-700">{attentionStatus}</p>}
  </>;
}
