"use client";

import { useId, useRef, useState } from "react";
import type { SaleProduct } from "@/domain/sale-builder";
import { formatNaira } from "@/domain/products";
import { SaleIcon } from "./sale-icon";

type PriceRow = Pick<SaleProduct, "id" | "name" | "size" | "full_crate_price" | "bottle_price">;

function Price({ value }: { value: number | null }) {
  return value === null ? <span className="text-xs text-stone-600">Not set</span> : formatNaira(value);
}

export function SalePriceCheck({ products }: { products: readonly PriceRow[] }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState(false);
  const searchTokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = opened ? products.filter((p) => {
    const label = [p.name, p.size].filter(Boolean).join(" ").toLowerCase();
    return searchTokens.every((token) => label.includes(token));
  }) : [];

  return <>
    <button ref={opener} type="button" aria-haspopup="dialog"
      className="depot-flow-control shrink-0" onClick={() => {
        dialog.current?.showModal();
        setOpened(true);
      }}>
      <SaleIcon name="search" className="size-4" /> Check prices
    </button>
    <dialog ref={dialog} aria-labelledby={id + "-title"}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.close();
      }}
      onClose={() => {
        setOpened(false);
        setQuery("");
        opener.current?.focus({ preventScroll: true });
      }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[85dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-2xl border border-stone-200 bg-white px-4 pb-5 pt-3 text-stone-950 shadow-xl backdrop:bg-black/50 sm:inset-0 sm:m-auto sm:max-w-lg sm:rounded-2xl">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <h2 id={id + "-title"} className="text-xl font-extrabold">Selling prices</h2>
        <button type="button" aria-label="Close price check"
          className="depot-flow-control shrink-0" onClick={() => dialog.current?.close()}>
          <SaleIcon name="close" className="size-4" />
        </button>
      </div>
      <label htmlFor={id + "-search"} className="sr-only">Search drink prices</label>
      <div className="relative mb-3">
        <SaleIcon name="search" className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-stone-600" />
        <input id={id + "-search"} type="search" value={query}
          className="h-10 min-h-0! rounded-xl! py-0! pl-10!" maxLength={120}
          placeholder="Search drinks" autoComplete="off" onChange={(e) => setQuery(e.target.value)} />
      </div>
      {opened && (matches.length ? (
        <table className="w-full border-collapse text-sm">
          <thead className="text-xs text-stone-600">
            <tr>
              <th scope="col" className="py-2 text-left">Drink</th>
              <th scope="col" className="py-2 pl-2 text-right">Crate</th>
              <th scope="col" className="py-2 pl-2 text-right">Bottle</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200 border-t border-stone-200">
            {matches.map((drink) => (
              <tr key={drink.id}>
                <th scope="row" className="py-2.5 text-left font-semibold">{drink.name}{drink.size ? " " + drink.size : ""}</th>
                <td className="whitespace-nowrap py-2.5 pl-2 text-right tabular-nums"><Price value={drink.full_crate_price} /></td>
                <td className="whitespace-nowrap py-2.5 pl-2 text-right tabular-nums"><Price value={drink.bottle_price} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p role="status" className="py-3 text-sm text-stone-600">{products.length ? "No drinks match that search." : "No drinks are set up yet."}</p>)}
    </dialog>
  </>;
}
