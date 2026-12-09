"use client";

import { useEffect, useId, useRef, useState } from "react";
import { formatNaira } from "@/domain/products";
import type { HomeSellingPrices, PriceRow } from "@/lib/actions/home-selling-prices";
import { SaleIcon } from "./sale-icon";

function Price({ value }: { value: number | null }) {
  return value === null ? <span className="text-xs text-[var(--review-muted)]">Not set</span> : formatNaira(value);
}

type PriceCheckProps =
  | { products: readonly PriceRow[]; source?: never; loadPrices?: never; saleAvailable?: never }
  | { products?: never; source: "home"; saleAvailable: boolean; loadPrices: () => Promise<HomeSellingPrices> };

export function SalePriceCheck({ products, source, loadPrices, saleAvailable }: PriceCheckProps) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const backdropPress = useRef(false);
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState(false);
  const [loaded, setLoaded] = useState<HomeSellingPrices | null>(null);
  const request = useRef(0);
  const prices = products ?? (loaded?.ok ? loaded.prices : []);
  const onHome = source === "home";

  useEffect(() => {
    const sheet = dialog.current;
    const viewport = window.visualViewport;
    if (!opened || !viewport || !sheet) return;

    function fitVisibleViewport() {
      if (!viewport || !sheet) return;
      const height = document.documentElement.clientHeight;
      // The Android keyboard normally shrinks only the visual viewport.
      // Ignore pinch zoom, which should not resize the dialog.
      const obscured = Math.max(0, height - viewport.height - viewport.offsetTop);
      const keyboard = viewport.scale === 1 && height - viewport.height > 100;
      if (keyboard) {
        sheet.style.setProperty("--price-sheet-bottom", `${Math.ceil(obscured)}px`);
        sheet.style.setProperty("--price-sheet-height", `${Math.max(0, Math.floor(viewport.height - 8))}px`);
      } else {
        sheet.style.removeProperty("--price-sheet-bottom");
        sheet.style.removeProperty("--price-sheet-height");
      }
    }

    fitVisibleViewport();
    viewport.addEventListener("resize", fitVisibleViewport);
    viewport.addEventListener("scroll", fitVisibleViewport);
    return () => {
      viewport.removeEventListener("resize", fitVisibleViewport);
      viewport.removeEventListener("scroll", fitVisibleViewport);
      sheet.style.removeProperty("--price-sheet-bottom");
      sheet.style.removeProperty("--price-sheet-height");
    };
  }, [opened]);

  async function readPrices() {
    if (!loadPrices) return;
    const ticket = ++request.current;
    setLoaded(null);
    let result: HomeSellingPrices;
    try {
      result = await loadPrices();
    } catch {
      result = { ok: false };
    }
    if (request.current === ticket) setLoaded(result);
  }
  const searchTokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = opened ? prices.filter((p) => {
    const label = [p.name, p.size].filter(Boolean).join(" ").toLowerCase();
    return searchTokens.every((token) => label.includes(token));
  }) : [];

  return <>
    <button ref={opener} type="button" aria-haspopup="dialog"
      aria-label={onHome ? "Selling prices" : undefined} title={onHome ? "Selling prices" : undefined}
      className={onHome
        ? `relative z-10 grid size-12 shrink-0 place-items-center rounded-xl border focus-visible:outline-2 focus-visible:outline-offset-2 ${saleAvailable
          ? "border-white/45 bg-white/10 text-white hover:bg-white/20 focus-visible:outline-white"
          : "border-stone-400 bg-white text-emerald-900 hover:border-emerald-700 focus-visible:outline-emerald-700"}`
        : "depot-flow-control shrink-0"} onClick={() => {
        dialog.current?.showModal();
        setOpened(true);
        if (loadPrices) void readPrices();
      }}>
      {onHome
        ? <svg aria-hidden="true" className="size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d="m20.5 14.3-6.2 6.2a1.5 1.5 0 0 1-2.1 0L3.5 11.8V3.5h8.3l8.7 8.7a1.5 1.5 0 0 1 0 2.1Z" />
            <circle cx="8" cy="8" r="1.25" />
          </svg>
        : <><SaleIcon name="search" className="size-4 shrink-0" /> Check prices</>}
    </button>
    <dialog ref={dialog} aria-labelledby={id + "-title"}
      onPointerDown={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        backdropPress.current = event.target === event.currentTarget && (
          event.clientX < bounds.left || event.clientX >= bounds.right ||
          event.clientY < bounds.top || event.clientY >= bounds.bottom
        );
      }}
      onPointerCancel={() => { backdropPress.current = false; }}
      onClick={(event) => {
        const pressedOutside = backdropPress.current;
        backdropPress.current = false;
        if (!pressedOutside || event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX >= bounds.right ||
            event.clientY < bounds.top || event.clientY >= bounds.bottom) event.currentTarget.close();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.close();
      }}
      onClose={() => {
        ++request.current;
        backdropPress.current = false;
        setOpened(false);
        setLoaded(null);
        setQuery("");
        opener.current?.focus({ preventScroll: true });
      }}
      className="fixed inset-x-0 bottom-[var(--price-sheet-bottom,0px)] top-auto m-0 max-h-[var(--price-sheet-height,85dvh)] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-2xl border border-[var(--rule)] bg-[var(--surface)] px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-[var(--foreground)] shadow-xl backdrop:bg-black/50 sm:inset-0 sm:m-auto sm:max-h-[85dvh] sm:max-w-lg sm:rounded-2xl">
      <div className="sticky top-0 z-10 -mx-4 bg-[var(--surface)] px-4 pb-2 pt-3">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <h2 id={id + "-title"} className="text-xl font-extrabold">Selling prices</h2>
        <button type="button" autoFocus aria-label="Close price check"
          className="depot-flow-control shrink-0" onClick={() => dialog.current?.close()}>
          <SaleIcon name="close" className="size-4" />
        </button>
      </div>
      <label htmlFor={id + "-search"} className="sr-only">Search drink prices</label>
      <div className="relative mt-1">
        <SaleIcon name="search" className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-[var(--review-muted)]" />
        <input id={id + "-search"} type="search" value={query}
          className="h-10 min-h-0! rounded-xl! py-0! pl-10!" maxLength={120}
          placeholder="Search drinks" autoComplete="off" onChange={(e) => setQuery(e.target.value)} />
      </div>
      </div>
      {opened && (loadPrices && loaded === null ? (
        <p role="status" className="py-3 text-sm text-[var(--review-muted)]">Loading prices…</p>
      ) : loaded?.ok === false ? (
        <div className="py-3 text-sm text-[var(--foreground)]">
          <p role="alert">Couldn’t load selling prices.</p>
          <button type="button" className="depot-flow-control mt-2" onClick={() => void readPrices()}>Try again</button>
        </div>
      ) : matches.length ? (
        <table className="w-full border-collapse text-sm">
          <thead className="text-xs text-[var(--review-muted)]">
            <tr>
              <th scope="col" className="py-2 text-left">Drink</th>
              <th scope="col" className="py-2 pl-2 text-right">Crate</th>
              <th scope="col" className="py-2 pl-2 text-right">Bottle</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--rule)] border-t border-[var(--rule)]">
            {matches.map((drink) => (
              <tr key={drink.id}>
                <th scope="row" className="py-2.5 text-left font-semibold">{drink.name}{drink.size ? " " + drink.size : ""}</th>
                <td className="whitespace-nowrap py-2.5 pl-2 text-right tabular-nums"><Price value={drink.full_crate_price} /></td>
                <td className="whitespace-nowrap py-2.5 pl-2 text-right tabular-nums"><Price value={drink.bottle_price} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p role="status" className="py-3 text-sm text-[var(--review-muted)]">{prices.length ? "No drinks match that search." : "No drinks are set up yet."}</p>)}
    </dialog>
  </>;
}
