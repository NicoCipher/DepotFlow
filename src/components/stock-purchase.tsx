"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { CustomerIcon } from "@/components/customer-icon";
import { ProductImage } from "@/components/product-image";
import { SaleIcon } from "@/components/sale-icon";
import { deliveryMoney, positiveWhole, type reviewDelivery, type DeliveryEntry, type DeliveryProduct, type DeliveryReceipt } from "@/domain/stock-deliveries";
import { reviewStockPurchase, saveStockDelivery, type DeliverySave } from "@/lib/depot/delivery-actions";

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
        <span>{line.name}<span className="block text-stone-600">{line.crates} × {deliveryMoney(line.costPerCrate)} per {line.returnable === false ? "pack" : "crate"}</span></span>
        <strong className="shrink-0">{deliveryMoney(line.subtotal)}</strong>
      </li>)}
    </ul>
  </details>;
}

const blank = (productId: string): DeliveryEntry => ({ productId, crates: "", cost: "" });
const rowClass = "flex min-h-14 w-full items-center gap-3 border-b border-[var(--rule)] py-2 text-left";
const backClass = "depot-flow-control -ml-3";
type Screen = "drinks" | "empties" | "review";
const labels = { drinks: "Drinks", empties: "Empties", review: "Review" } as const;

export function StockPurchase({ businessId, ownerId, products, today, initialProduct, recent }: {
  businessId: string | null; ownerId: string; products: DeliveryProduct[]; today: string;
  initialProduct?: string; recent: DeliveryReceipt[];
}) {
  const [entries, setEntries] = useState<DeliveryEntry[]>([]);
  const [edit, setEdit] = useState<DeliveryEntry | null>(() =>
    initialProduct && products.some(p => p.id === initialProduct) ? blank(initialProduct) : null);
  const [screen, setScreen] = useState<Screen>("drinks");
  const [date, setDate] = useState(today);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [verified, setVerified] = useState<Review>();
  const [requestId, setRequestId] = useState<string>();
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<DeliverySave>();
  const [pending, start] = useTransition();
  const productsById = new Map(products.map(product => [product.id, product]));
  const active = edit ? productsById.get(edit.productId) : undefined;
  const entered = new Map(entries.map(e => [e.productId, e]));
  const totals = entries.reduce((sum, entry) => sum + Number(entry.crates) * Number(entry.cost), 0);
  const matches = products.filter(p => query.trim().toLowerCase().split(/\s+/).every(word => p.name.toLowerCase().includes(word)));
  const keep = result?.state === "unconfirmed";
  const base = businessId ? `/businesses/${businessId}` : "";

  function move(next: Screen) {
    setMessage("");
    setScreen(next);
    window.scrollTo(0, 0);
  }
  function changeDrink(id: string) {
    setEdit(entered.get(id) ?? blank(id));
    setMessage("");
    window.scrollTo(0, 0);
  }
  function startReview() {
    if (!entries.length || pending) return;
    setMessage("");
    start(async () => {
      const answer = await reviewStockPurchase(businessId, ownerId, entries)
        .catch(() => ({ message: "Couldn’t check the empties. Try again." }));
      if ("message" in answer) { setMessage(answer.message); return; }
      setVerified(answer.draft);
      setRequestId(undefined);
      setResult(undefined);
      move("empties");
    });
  }
  function save() {
    if (!verified || !requestId || pending) return;
    start(async () => {
      const response = await saveStockDelivery(businessId, ownerId, requestId, date, verified.lines)
        .catch((): DeliverySave => ({ state: "unconfirmed", message: "Couldn’t confirm the save. Retry this same purchase." }));
      setResult(previous => previous?.state === "unconfirmed" && response.state !== "saved"
        ? { state: "unconfirmed", message: response.message }
        : response);
      if (response.state === "saved") window.scrollTo(0, 0);
    });
  }
  if (result?.state === "saved") return <div className="space-y-4">
    <section className={panel} role="status">
      <h2 className="flex items-center gap-2 text-xl font-bold"><CustomerIcon name="check" className="size-6 text-emerald-800" /> Purchase saved</h2>
      <p className="mt-1 mb-4 text-sm text-stone-600">Drinks added to stock.</p>
      <Receipt receipt={result.receipt} />
    </section>
    <a href={`${base}/stock/receive`} className="primary inline-flex min-h-12 w-full items-center justify-center">Record another purchase</a>
  </div>;

  const alert = message ? <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">{message}</p> : null;
  const tabs = <ol aria-label="Purchase progress" className="grid grid-cols-3 gap-2 text-center text-xs font-bold">
    {Object.entries(labels).map(([key, label]) =>
      <li key={key} aria-current={screen === key ? "step" : undefined}
        className={`rounded-lg border px-2 py-2 ${screen === key ? "border-emerald-200 bg-emerald-50 text-emerald-950" : "border-[var(--rule)] text-stone-600"}`}>{label}</li>)}
  </ol>;

  if (edit && active) {
    const count = positiveWhole(edit.crates, 2147483647);
    const cost = positiveWhole(edit.cost, 999999999);
    return <div className="space-y-4">{tabs}
      <section className={panel}>
        <button type="button" className={backClass} onClick={() => { setEdit(null); setMessage(""); }}>
          <CustomerIcon name="chevron" className="size-4 rotate-180" /> Back to drinks
        </button>
        <div className="mb-4 mt-2 flex items-center gap-3">
          <span className="size-12 shrink-0 overflow-hidden rounded-xl"><ProductImage name={active.name} src={active.image} /></span>
          <div><h2 className="text-xl font-extrabold">{active.name}</h2><p className="text-xs text-stone-600">{active.bottlesPerCrate} per {active.returnable ? "crate" : "pack"}</p></div>
        </div>
        <form className="space-y-4" onSubmit={event => {
          event.preventDefault();
          if (count === null || cost === null || count * cost > 999999999999) {
            setMessage("Enter a valid quantity and cost.");
            return;
          }
          setEntries(items => items.some(item => item.productId === edit.productId)
            ? items.map(item => item.productId === edit.productId ? edit : item) : [...items, edit]);
          setEdit(null); setQuery(""); setMessage(""); window.scrollTo(0, 0);
        }}>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm font-semibold">{active.returnable ? "Crates received" : "Packs received"}<input className="mt-1 w-full" value={edit.crates} required inputMode="numeric"
              maxLength={10} pattern="[0-9]+" onChange={e => setEdit({ ...edit, crates: e.target.value })} /></label>
            <label className="text-sm font-semibold">{active.returnable ? "Cost per crate (₦)" : "Cost per pack (₦)"}<input className="mt-1 w-full" value={edit.cost} required inputMode="numeric"
              maxLength={9} pattern="[0-9]+" onChange={e => setEdit({ ...edit, cost: e.target.value })} /></label>
          </div>
          {count !== null && cost !== null && count * cost <= 999999999999 && <div className="flex justify-between rounded-xl bg-emerald-50 px-3 py-3 text-sm text-emerald-950">
            <span>Drink cost</span><strong>{deliveryMoney(count * cost)}</strong>
          </div>}
          {alert}
          <button type="submit" className="primary min-h-12 w-full">{entered.has(edit.productId) ? "Update drink" : "Add to purchase"}</button>
          {entered.has(edit.productId) && <button type="button" className="secondary min-h-11 w-full"
            onClick={() => { setEntries(items => items.filter(item => item.productId !== edit.productId)); setEdit(null); setMessage(""); }}>Remove drink</button>}
        </form>
      </section>
    </div>;
  }

  if (screen === "empties" && verified) return <div className="space-y-4">{tabs}
    <section className={panel}>
      <h2 className="text-xl font-extrabold">Empties given out</h2>
      <p className="mt-1 text-sm text-stone-600">{verified.empties.length ? "Check the matching empty crates going out for these drinks." : "No empties to give out for these packs."}</p>
      <ul className="mt-3 divide-y divide-[var(--rule)]">
        {verified.empties.map(item => <li key={item.id} className="flex items-center gap-3 py-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-800"><CustomerIcon name="crate" className="size-5" /></span>
          <span className="min-w-0 flex-1"><strong className="block">{item.name}</strong>
            <span className="text-sm text-stone-600">{item.before} in stock · {item.before - item.used} left</span>
          </span>
          <strong className="shrink-0">{item.used} out</strong>
        </li>)}
      </ul>
    </section>
    <div className="flex gap-2">
      <button type="button" className="secondary min-h-12" onClick={() => move("drinks")}>Back</button>
      <button type="button" className="primary min-h-12 flex-1" onClick={() => { setRequestId(crypto.randomUUID()); move("review"); }}>Review purchase</button>
    </div>
  </div>;

  if (screen === "review" && verified) return <div className="space-y-4">{tabs}
    <form className={panel} onSubmit={event => { event.preventDefault(); save(); }}>
      <label className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
        Purchase date <input type="date" required value={date} max={today} min="0001-01-01" disabled={pending || keep}
          onChange={e => setDate(e.target.value)} />
      </label>
      <ul className="divide-y divide-[var(--rule)]">
        {verified.items.map(({ product, crates, cost, subtotal }) => <li key={product.id} className="flex justify-between gap-3 py-3">
          <div className="min-w-0"><strong className="block">{product.name}</strong><p className="text-sm text-stone-600">{crates} × {deliveryMoney(cost)} per {product.returnable ? "crate" : "pack"}</p></div>
          <strong className="shrink-0 tabular-nums">{deliveryMoney(subtotal)}</strong>
        </li>)}
      </ul>
      <div className="my-3 flex items-baseline justify-between gap-2 rounded-xl bg-emerald-50 px-3 py-3 text-emerald-950">
        <span className="text-sm font-semibold">Total cost</span><strong className="text-xl tabular-nums">{deliveryMoney(verified.total)}</strong>
      </div>
      <p className="mb-4 text-sm text-stone-600">{[verified.crates ? `${verified.crates} crates in` : "", verified.packs ? `${verified.packs} packs in` : "", verified.crates ? `${verified.crates} matching empties out` : "No empties out"].filter(Boolean).join(" · ")}</p>
      {result?.message && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950" role="alert">{result.message}</p>}
      {keep && <>
        <p className="mb-2 break-all text-xs text-stone-600">Purchase reference: {requestId}</p>
        <Link href="/sign-in?next=%2Fbusinesses" target="_blank" rel="noopener noreferrer" className="quiet-link mb-3 inline-block text-sm">Sign in in a new tab</Link>
      </>}
      <div className="flex gap-2">
        <button type="button" className="secondary min-h-12" disabled={pending || keep}
          onClick={() => move(result?.state === "rejected" ? "drinks" : "empties")}>{result?.state === "rejected" ? "Check again" : "Back"}</button>
        <button type="submit" className="primary min-h-12 flex-1" disabled={pending || result?.state === "rejected"}>
          {pending ? "Saving…" : keep ? "Retry same purchase" : "Save purchase"}
        </button>
      </div>
    </form>
  </div>;

  return <div className="space-y-3">{tabs}
    {entries.length > 0 && <details className="rounded-xl border border-emerald-200 bg-emerald-50 px-3">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-emerald-950">
        <CustomerIcon name="crate" className="size-4 shrink-0" /><strong>This purchase</strong>
        <span className="mr-auto">{entries.length} {entries.length === 1 ? "drink" : "drinks"}</span>
        <strong className="tabular-nums">{deliveryMoney(totals)}</strong><CustomerIcon name="chevron" className="size-4 rotate-90" />
      </summary>
      {entries.map(item => <button type="button" key={item.productId}
        className="flex min-h-11 w-full items-center gap-2 border-t border-emerald-200 text-left text-sm" onClick={() => changeDrink(item.productId)}>
        <span className="min-w-0 flex-1 font-semibold">{productsById.get(item.productId)?.name}</span><span>{item.crates} {productsById.get(item.productId)?.returnable ? "crates" : "packs"}</span><SaleIcon name="edit" className="size-4 shrink-0" />
      </button>)}
    </details>}
    <section aria-label="Pick drinks">
      <h2 className="mb-2 text-xl font-extrabold">Pick drinks</h2>
      <label className="relative block">
        <SaleIcon name="search" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-stone-500" />
        <input type="search" aria-label="Find a drink" placeholder="Find a drink" value={query} className="min-h-11 w-full pl-9"
          onChange={e => { setQuery(e.target.value); setShowAll(false); }} />
      </label>
      <ul className="mt-2" aria-label="Drinks available for purchase">
        {matches.slice(0, showAll ? undefined : 8).map(product => <li key={product.id}>
          <button type="button" className={rowClass}
            disabled={pending || (!entered.has(product.id) && entries.length >= 50)} onClick={() => changeDrink(product.id)}>
            <span className="size-9 shrink-0 overflow-hidden rounded-lg"><ProductImage name={product.name} src={product.image} /></span>
            <span className="min-w-0 flex-1"><strong className="block text-sm">{product.name}</strong>
              <span className="text-xs text-stone-600">{entered.has(product.id) ? `${entered.get(product.id)?.crates} ${product.returnable ? "crates" : "packs"} added` : `${product.bottlesPerCrate} per ${product.returnable ? "crate" : "pack"}${product.stock === 0 ? " · Out of stock" : ""}`}</span>
            </span>
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-900">
              <SaleIcon name={entered.has(product.id) ? "edit" : "plus"} className="size-4" />
            </span>
          </button>
        </li>)}
      </ul>
      {matches.length === 0 && <p className="py-3 text-sm text-stone-600">No matching drinks.</p>}
      {matches.length > 8 && !showAll && <button type="button" className="depot-flow-control" onClick={() => setShowAll(true)}>Show all drinks</button>}
    </section>
    {alert}
    <div className="sticky sale-sticky-actions z-10 rounded-xl bg-[var(--surface)] py-2">
      <button type="button" className="primary min-h-12 w-full" disabled={!entries.length || pending} onClick={startReview}>
        {pending ? "Checking empties…" : "Next: Empties"}
      </button>
    </div>
    {recent.length > 0 && <details className={panel}>
      <summary className="cursor-pointer text-base font-extrabold">Purchase history</summary>
      <div className="mt-3 space-y-2">{recent.map(receipt => <Receipt key={receipt.id} receipt={receipt} />)}</div>
    </details>}
  </div>;
}
