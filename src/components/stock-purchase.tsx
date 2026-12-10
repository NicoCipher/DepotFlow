"use client";

import { useState, useTransition } from "react";
import { CustomerIcon } from "@/components/customer-icon";
import { ProductImage } from "@/components/product-image";
import { formatQuantity } from "@/domain/quantity";
import { deliveryMoney, reviewDelivery, type DeliveryEntry, type DeliveryProduct, type DeliveryReceipt } from "@/domain/stock-deliveries";
import { saveStockDelivery, type DeliverySave } from "@/lib/depot/delivery-actions";

type Review = ReturnType<typeof reviewDelivery>;
const panel = "rounded-2xl border border-stone-200 bg-white p-4 sm:p-5";

function Receipt({ receipt }: { receipt: DeliveryReceipt }) {
  return <details className="rounded-xl border border-stone-200 bg-white px-3">
    <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 text-sm font-semibold">
      <span>{receipt.receivedOn} · {receipt.lines.length} {receipt.lines.length === 1 ? "drink" : "drinks"}</span>
      <span>{deliveryMoney(receipt.total)}</span>
    </summary>
    <ul className="divide-y divide-stone-100">
      {receipt.lines.map(line => <li key={line.productId} className="flex justify-between gap-2 py-3 text-sm">
        <span>{line.name}<span className="block text-stone-600">{line.crates} × {deliveryMoney(line.costPerCrate)} per crate</span></span>
        <strong className="shrink-0">{deliveryMoney(line.subtotal)}</strong>
      </li>)}
    </ul>
  </details>;
}

export function StockPurchase({ businessId, ownerId, products, today, initialProduct, recent }: {
  businessId: string | null; ownerId: string; products: DeliveryProduct[]; today: string;
  initialProduct?: string; recent: DeliveryReceipt[];
}) {
  const makeEntry = (productId: string): DeliveryEntry => ({ productId, crates: "", cost: "" });
  const [entries, setEntries] = useState<DeliveryEntry[]>(() =>
    products.some(p => p.id === initialProduct) ? [makeEntry(initialProduct!)] : []);
  const [date, setDate] = useState(today);
  const [search, setSearch] = useState("");
  const [all, setAll] = useState(false);
  const [review, setReview] = useState<{ draft: Review; key: string; date: string }>();
  const [error, setError] = useState("");
  const [result, setResult] = useState<DeliverySave>();
  const [pending, start] = useTransition();

  const selected = new Set(entries.map(item => item.productId));
  const matches = products.filter(item => !selected.has(item.id) &&
    search.trim().toLowerCase().split(/\s+/).every(word => item.name.toLowerCase().includes(word)));

  function edit(productId: string, name: "crates" | "cost", value: string) {
    setEntries(items => items.map(item => item.productId === productId ? { ...item, [name]: value } : item));
    setError("");
  }
  function send() {
    if (!review || pending) return;
    start(async () => {
      const response = await saveStockDelivery(businessId, ownerId, review.key, review.date, review.draft.lines)
        .catch((): DeliverySave => ({ state: "unconfirmed", message: "Couldn’t confirm the save. Retry this same purchase." }));
      setResult(previous => previous?.state === "unconfirmed" && response.state !== "saved"
        ? { state: "unconfirmed", message: response.message }
        : response);
    });
  }
  if (result?.state === "saved") return <div className="space-y-4">
    <section className={panel} role="status">
      <h2 className="flex items-center gap-2 text-xl font-bold"><CustomerIcon name="check" className="size-6 text-emerald-800" /> Purchase saved</h2>
      <p className="mt-1 mb-4 text-sm text-stone-600">Stock and matching empties are updated.</p>
      <Receipt receipt={result.receipt} />
    </section>
    <a href={businessId ? `/businesses/${businessId}/stock/receive` : "/stock/receive"} className="primary inline-flex min-h-12 w-full items-center justify-center">Record another purchase</a>
  </div>;

  if (review) return <section className={panel} aria-label="Purchase review">
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="text-xl font-extrabold">Review purchase</h2>
      <span className="text-sm text-stone-600">{review.date}</span>
    </div>
    <ul className="divide-y divide-stone-100">
      {review.draft.items.map(({ product, crates, cost, subtotal }) => <li key={product.id} className="flex justify-between gap-3 py-3">
        <div><div className="font-semibold">{product.name}</div><p className="text-sm text-stone-600">{crates} × {deliveryMoney(cost)} per crate</p></div>
        <strong className="shrink-0">{deliveryMoney(subtotal)}</strong>
      </li>)}
    </ul>
    <div className="mt-2 flex items-baseline justify-between gap-2 rounded-xl bg-emerald-50 px-3 py-3 text-emerald-950">
      <span className="text-sm font-semibold">Total cost <span className="font-normal">· {review.draft.crates} crates</span></span>
      <strong className="text-xl tabular-nums">{deliveryMoney(review.draft.total)}</strong>
    </div>
    <div className="my-4 text-sm text-stone-700">
      <h3 className="mb-1 font-bold">Empties to deduct</h3>
      <ul className="space-y-1">{review.draft.empties.map(e => <li key={`${e.name}:${e.before}:${e.used}`}>{e.used} × {e.name}</li>)}</ul>
    </div>
    {result?.message && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950" role="alert">{result.message}</p>}
    <div className="flex gap-2">
      <button type="button" className="secondary min-h-12" onClick={() => { setReview(undefined); setResult(undefined); }}
        disabled={pending || result?.state === "unconfirmed"}>Edit</button>
      <button type="button" className="primary min-h-12 flex-1" onClick={send} disabled={pending || result?.state === "rejected"}>
        {pending ? "Saving…" : result?.state === "unconfirmed" ? "Retry same purchase" : "Save purchase"}
      </button>
    </div>
    {result?.state === "rejected" && <p className="mt-3 text-sm text-stone-600">If stock changed, reload before trying the purchase again.</p>}
  </section>;

  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    try {
      setReview({ draft: reviewDelivery(entries, products), key: crypto.randomUUID(), date });
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Check the purchase details."); }
  }}>
    <section className={panel}>
      <label className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
        Purchase date <input className="min-w-0" type="date" required value={date} max={today} min="0001-01-01" onChange={e => setDate(e.target.value)} />
      </label>
    </section>
    {entries.length > 0 && <section className={panel} aria-label="Drinks in this purchase">
      <h2 className="text-lg font-extrabold">This purchase <span className="ml-1 text-sm text-emerald-800">{entries.length}</span></h2>
      <ul className="divide-y divide-stone-100">
        {entries.map(entry => {
          const p = products.find(item => item.id === entry.productId)!;
          return <li key={p.id} className="space-y-2 py-3">
            <div className="flex items-center gap-3">
              <span className="size-9 shrink-0 overflow-hidden rounded-lg"><ProductImage name={p.name} src={p.image} /></span>
              <span className="min-w-0 flex-1"><strong className="block">{p.name}</strong>
                <span className="text-xs text-stone-600">{p.bottlesPerCrate} per crate · {formatQuantity(p.stock, p.bottlesPerCrate)} in stock</span>
              </span>
              <button type="button" className="min-h-10 rounded-lg px-2 text-sm font-semibold text-stone-600" aria-label={`Remove ${p.name}`}
                onClick={() => { setEntries(items => items.filter(item => item.productId !== p.id)); setError(""); }}>Remove</button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="min-w-0 text-sm font-semibold">Crates received<input aria-label={`${p.name} crates received`} className="mt-1 w-full" inputMode="numeric" pattern="[0-9]+" required
                value={entry.crates} onChange={e => edit(p.id, "crates", e.target.value)} /></label>
              <label className="min-w-0 text-sm font-semibold">Cost per crate (₦)<input aria-label={`${p.name} cost per crate`} className="mt-1 w-full" inputMode="numeric" pattern="[0-9]+" required
                value={entry.cost} onChange={e => edit(p.id, "cost", e.target.value)} /></label>
            </div>
          </li>;
        })}
      </ul>
    </section>}
    <section className={panel}>
      <h2 className="mb-2 text-lg font-extrabold">Add drinks</h2>
      <input type="search" aria-label="Find a drink" placeholder="Find a drink" value={search} className="w-full" onChange={e => setSearch(e.target.value)} />
      <ul className="mt-1 divide-y divide-stone-100">
        {matches.slice(0, all ? undefined : 8).map(product => <li key={product.id}>
          <button type="button" className="flex min-h-14 w-full items-center gap-3 text-left disabled:opacity-50"
            disabled={entries.length >= 50} onClick={() => { setEntries(items => [...items, makeEntry(product.id)]); setSearch(""); setError(""); }}>
            <span className="size-9 shrink-0 overflow-hidden rounded-lg"><ProductImage name={product.name} src={product.image} /></span>
            <span className="min-w-0 flex-1 text-sm font-semibold">{product.name}</span><span aria-hidden="true" className="text-xl text-emerald-800">+</span>
          </button>
        </li>)}
      </ul>
      {!matches.length && <p className="pt-3 text-sm text-stone-600">{search ? "No matching drinks." : "No more drinks to add."}</p>}
      {matches.length > 8 && !all && <button type="button" className="secondary mt-2 min-h-10" onClick={() => setAll(true)}>Show all</button>}
    </section>
    {error && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950" role="alert">{error}</p>}
    <button type="submit" className="primary min-h-12 w-full" disabled={!entries.length}>Review purchase</button>
    {recent.length > 0 && <section className="space-y-2">
      <h2 className="text-lg font-extrabold">Purchase history</h2>
      {recent.map(receipt => <Receipt key={receipt.id} receipt={receipt} />)}
    </section>}
  </form>;
}
