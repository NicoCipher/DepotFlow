"use client";

import Link from "next/link";
import { breweryLabels, type Brewery } from "@/domain/brewery-surplus-empty-stock";
import { useEffect, useState, useTransition } from "react";
import { classifyCataloguePurchaseChoices, firstCataloguePurchaseKey, purchaseCatalogueMatches, purchasePackageLabel, type CataloguePurchaseChoice } from "@/domain/purchase-catalogue";
import { CustomerIcon } from "@/components/customer-icon";
import { parsePurchaseDraft, purchaseDraftKey } from "@/domain/purchase-draft";
import { PurchaseFirstCatalogue } from "@/components/purchase-first-catalogue";
import { PurchaseBreweryEmpties } from "@/components/purchase-brewery-empties";
import { ProductImage } from "@/components/product-image";
import { SaleIcon } from "@/components/sale-icon";
import { applyPooledPurchaseCounts, pooledPurchaseGroups, completeBreweryChoices, deliveryMoney, mediumNbQuickSelection, plannedPurchaseProducts, positiveWhole, purchaseCount, purchaseLineCost, purchaseReceiptBreweryTotals, purchaseQuantity, reviewDelivery, type DeliveryAttempt, type DeliveryEntry, type DeliveryProduct, type DeliveryReceipt } from "@/domain/stock-deliveries";
import { dismissStockPurchase, resumeStockPurchase, reviewStockPurchase, saveStockDelivery, type DeliverySave } from "@/lib/depot/delivery-actions";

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
        <span>{line.name}{line.alternateCratesOut ? <span className="block text-xs text-stone-600">{line.alternateCratesOut} × {line.alternateCrateName} out</span> : null}<span className="block text-stone-600">{purchaseQuantity(line.crates, line.looseBottles ?? 0, line.bottlesPerCrate ?? 1, line.returnable, line.packKind)} · {deliveryMoney(line.costPerCrate)}/{line.packKind ? purchasePackageLabel(line.packKind) : line.returnable === false ? "pack" : "crate"}</span>{((line.extraCratesOut ?? 0) > 0 || (line.emptyBottlesOut ?? 0) > 0) && <span className="block text-xs text-stone-600">{[line.extraCratesOut ? `${line.extraCratesOut} empty crates` : "", line.emptyBottlesOut ? `${line.emptyBottlesOut} loose empties` : ""].filter(Boolean).join(" + ")} out</span>}</span>
        <strong className="shrink-0">{deliveryMoney(line.subtotal)}</strong>
      </li>)}
    </ul>
    <PurchaseBreweryEmpties groups={purchaseReceiptBreweryTotals(receipt.lines)} />
  </details>;
}

const blank = (productId: string): DeliveryEntry => ({ productId, crates: "", cost: "" });
const rowClass = "flex min-h-14 w-full items-center gap-3 border-b border-[var(--rule)] py-2 text-left";
const backClass = "depot-flow-control -ml-3";
type Screen = "drinks" | "empties" | "review";
const labels = { drinks: "Drinks", empties: "Empties", review: "Review" } as const;

export function StockPurchase({ businessId, ownerId, products, today, initialProduct, recent, initialAttempt, catalogue = null, nbAvailable = 0 }: {
  businessId: string | null; ownerId: string; products: DeliveryProduct[]; today: string;
  nbAvailable?: number; initialProduct?: string; recent: DeliveryReceipt[]; initialAttempt?: DeliveryAttempt; catalogue?: CataloguePurchaseChoice[] | null;
}) {
  const draftKey = purchaseDraftKey(ownerId, businessId);
  const [loadedDraftKey, setLoadedDraftKey] = useState<string>();
  const [restored, setRestored] = useState(false);
  const [firstSaved, setFirstSaved] = useState(false);
  const [firstCatalogue, setFirstCatalogue] = useState<CataloguePurchaseChoice>();
  const [entries, setEntries] = useState<DeliveryEntry[]>([]);
  const [edit, setEdit] = useState<DeliveryEntry | null>(() =>
    initialProduct && products.some(p => p.id === initialProduct) ? blank(initialProduct) : null);
  const [screen, setScreen] = useState<Screen>("drinks");
  const [date, setDate] = useState(today);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [emptiesDetails, setEmptiesDetails] = useState(false);
  const [pooledCounts, setPooledCounts] = useState<Partial<Record<Brewery, string>>>({});
  const [pooledReview, setPooledReview] = useState(false);
  const [editEmpties, setEditEmpties] = useState<string[]>([]);
  const [verified, setVerified] = useState<Review>();
  const [requestId, setRequestId] = useState<string>();
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<DeliverySave | undefined>(() =>
    initialAttempt?.receipt ? { state: "saved", receipt: initialAttempt.receipt } : undefined);
  const [pending, start] = useTransition();
  const planned = plannedPurchaseProducts(catalogue);
  const productsById = new Map([...products, ...planned].map(product => [product.id, product]));
  const active = edit ? productsById.get(edit.productId) : undefined;
  const entered = new Map(entries.map(e => [e.productId, e]));
  function entryQuantity(entry: DeliveryEntry, product: DeliveryProduct) {
    return purchaseQuantity(Number(entry.crates), entry.loose ?? 0, product.bottlesPerCrate, product.returnable, product.packKind);
  }
  const totals = entries.reduce((sum, entry) =>
    sum + purchaseLineCost(Number(entry.crates), entry.loose ?? 0,
      productsById.get(entry.productId)?.bottlesPerCrate ?? 1, Number(entry.cost)), 0);
  const matches = [...products, ...planned].filter(p => purchaseCatalogueMatches(p.name, query));
  const { first, unavailable } = classifyCataloguePurchaseChoices(catalogue ?? [], [...products, ...planned], query, businessId !== null);
  const rowLimit = showAll ? undefined : 8;
  const visibleProducts = matches.slice(0, rowLimit);
  // A searched first-purchase match must not be buried below the browse limit.
  const visibleFirst = query.trim() || showAll ? first : first.slice(0, 8 - visibleProducts.length);
  useEffect(() => {
    if (initialAttempt || loadedDraftKey === draftKey) return;
    const timer = window.setTimeout(() => {
      try {
        const draft = parsePurchaseDraft(localStorage.getItem(draftKey));
        if (draft) {
          const currentIds = new Set([...products, ...plannedPurchaseProducts(catalogue)].map(product => product.id));
          const carry = draft.entries.filter(line => currentIds.has(line.productId));
          setEntries(carry);
          if (initialProduct && currentIds.has(initialProduct)) {
            setEdit(draft.edit?.productId === initialProduct ? draft.edit :
              carry.find(line => line.productId === initialProduct) ?? blank(initialProduct));
          } else {
            setEdit(draft.edit && currentIds.has(draft.edit.productId) ? draft.edit : null);
          }
          setDate(draft.date <= today ? draft.date : today);
          setRestored(true);
        }
        if (businessId && catalogue) {
          // A submitted request always wins over an editable draft.
          const outstanding = catalogue.filter(row => row.firstPurchase &&
            localStorage.getItem(firstCataloguePurchaseKey(ownerId, businessId, row.id)));
          if (outstanding.length === 1) setFirstCatalogue(outstanding[0]);
          else if (!outstanding.length && draft?.firstId) {
            const existing = catalogue.find(row => row.id === draft.firstId &&
              row.firstPurchase?.ready && !row.firstPurchase.alreadySetUp);
            if (existing) setFirstCatalogue(existing);
          }
        }
      } catch { /* Storage may be unavailable; the form still works. */ }
      setLoadedDraftKey(draftKey);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [businessId, catalogue, draftKey, initialAttempt, initialProduct, loadedDraftKey, ownerId, products, today]);
  useEffect(() => {
    if (initialAttempt || loadedDraftKey !== draftKey || result?.state === "unconfirmed") return;
    try {
      const firstId = firstSaved ? undefined : firstCatalogue?.id;
      if (result?.state === "saved" || (!entries.length && !edit && !firstId && date === today)) {
        localStorage.removeItem(draftKey);
      } else {
        // Intention only. Never persist a confirmed quote, request ID, or
        // expected balances here; review pulls them fresh before posting.
        localStorage.setItem(draftKey, JSON.stringify({ date: date || today, entries, edit, firstId }));
      }
    } catch { /* Avoid blocking the form on a browser storage quota. */ }
  }, [date, draftKey, edit, entries, firstCatalogue, firstSaved, initialAttempt, loadedDraftKey, result, today]);
  const keep = result?.state === "unconfirmed";
  const base = businessId ? `/businesses/${businessId}` : "";

  function move(next: Screen) {
    setMessage("");
    setScreen(next);
    window.scrollTo(0, 0);
  }
  function resetPurchaseEmpties(line: DeliveryEntry): DeliveryEntry {
    return { productId: line.productId, cost: line.cost, crates: line.crates, loose: line.loose };
  }
  function changeDrink(id: string) {
    setEdit(entered.get(id) ?? blank(id));
    setMessage("");
    window.scrollTo(0, 0);
  }
  function startReview() {
    if (!entries.length || pending) return;
    setMessage("");
    setPooledCounts({});
    setPooledReview(false);
    start(async () => {
      const answer = await reviewStockPurchase(businessId, ownerId, entries, true)
        .catch(() => ({ message: "Couldn’t check the empties. Try again." }));
      if ("message" in answer) { setMessage(answer.message); return; }
      setVerified(answer.draft);
      setRequestId(undefined);
      setResult(undefined);
      setEmptiesDetails(entries.some(line => [line.fullCratesOut, line.outCrates, line.outBottles, line.returnedOut, line.swapOut].some(v => Number(v) > 0)));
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
  function clearAttempt(id: string, saved: boolean) {
    setMessage("");
    start(async () => {
      const cleared = await dismissStockPurchase(businessId, id, saved).catch(() => false);
      if (cleared) {
        try { localStorage.removeItem(draftKey); } catch { /* Posting is already confirmed. */ }
        window.location.assign(`${base}/stock/receive`);
      } else {
        setMessage("Couldn’t close this purchase. Reload to check it before starting another.");
      }
    });
  }

  if (result?.state === "saved") return <div className="space-y-4">
    <section className={panel} role="status">
      <h2 className="flex items-center gap-2 text-xl font-bold"><CustomerIcon name="check" className="size-6 text-emerald-800" /> Purchase saved</h2>
      <p className="mt-1 mb-4 text-sm text-stone-600">Drinks added to stock.</p>
      <Receipt receipt={result.receipt} />
    </section>
    {message && <p role="alert" className="text-sm text-amber-900">{message}</p>}
    <button type="button" disabled={pending} onClick={() => clearAttempt(result.receipt.id, true)}
      className="primary min-h-12 w-full">Record another purchase</button>
  </div>;

  if (initialAttempt) return <section className={panel}>
    <h2 className="text-xl font-extrabold">Finish your last purchase</h2>
    <p className="mt-1 mb-3 text-sm text-stone-600">The save wasn’t confirmed. Continue this purchase instead of entering it again.</p>
    {result?.message && <p role="alert" className="mb-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-950">{result.message}</p>}
    {message && <p role="alert" className="mb-3 text-sm text-amber-900">{message}</p>}
    <p className="mb-3 text-sm font-semibold">Purchase date: {initialAttempt.receivedOn}</p>
    <button type="button" disabled={pending} className="primary min-h-12 w-full"
      onClick={() => {
        if (result?.state === "rejected") { clearAttempt(initialAttempt.requestId, false); return; }
        start(async () => setResult(await resumeStockPurchase(businessId, initialAttempt.requestId)
          .catch((): DeliverySave => ({ state: "unconfirmed", message: "Couldn’t check the purchase. Try again." }))));
      }}>
      {pending ? "Checking…" : result?.state === "rejected" ? "Discard and review again" : "Continue purchase"}
    </button>
  </section>;

  if (loadedDraftKey !== draftKey) return <p role="status" className="text-sm text-[var(--review-muted)]">Opening purchase…</p>;

  if (businessId && firstCatalogue?.firstPurchase) {
    return <PurchaseFirstCatalogue depotId={businessId} ownerId={ownerId} name={firstCatalogue.name} units={firstCatalogue.firstPurchase.units} packKind={firstCatalogue.firstPurchase.packKind}
      catalogueId={firstCatalogue.id} nbAvailable={firstCatalogue.id==="8c0fed6f-0241-4f32-b8fa-a35b16da2e69"?nbAvailable:0} today={today} onSaved={() => setFirstSaved(true)} onBack={() => { setFirstCatalogue(undefined); setFirstSaved(false); }} />;
  }

  const alert = <>{restored && <p role="status" className="text-sm font-medium text-emerald-800">Purchase draft restored. Review before saving.</p>}
    {message && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">{message}</p>}</>;
  const tabs = <ol aria-label="Purchase progress" className="grid grid-cols-3 gap-2 text-center text-xs font-bold">
    {Object.entries(labels).map(([key, label]) =>
      <li key={key} aria-current={screen === key ? "step" : undefined}
        className={`rounded-lg border px-2 py-2 ${screen === key ? "border-emerald-200 bg-emerald-50 text-emerald-950" : "border-[var(--rule)] text-stone-600"}`}>{label}</li>)}
  </ol>;

  if (edit && active) {
    const loose = edit.loose ?? 0;
    const count = purchaseCount(edit.crates, loose, active);
    const cost = positiveWhole(edit.cost, 999999999);
    const subtotal = count !== null && cost !== null ? purchaseLineCost(count, loose, active.bottlesPerCrate, cost) : null;
    return <div className="space-y-3">
      <section className={panel}>
        <button type="button" className={backClass} onClick={() => { setEdit(null); setMessage(""); }}>
          <CustomerIcon name="chevron" className="size-4 rotate-180" /> Back to drinks
        </button>
        <div className="mb-4 mt-2 flex items-center gap-3">
          <span className="size-12 shrink-0 overflow-hidden rounded-xl"><ProductImage name={active.name} src={active.image} /></span>
          <div><h2 className="text-xl font-extrabold">{active.name}</h2><p className="text-xs text-stone-600">{active.bottlesPerCrate} per {active.returnable ? "crate" : purchasePackageLabel(active.packKind ?? "pack_bottles")}</p></div>
        </div>
        <form className="space-y-3" onSubmit={event => {
          event.preventDefault();
          if (subtotal === null || subtotal > 999999999999) {
            setMessage("Enter a valid quantity and cost.");
            return;
          }
          setEntries(items => {
            const previous = items.find(item => item.productId === edit.productId);
            const next = previous ? items.map(item => item.productId === edit.productId ? edit : item) : [...items, edit];
            return businessId && (!previous || previous.crates !== edit.crates || previous.loose !== edit.loose)
              ? next.map(resetPurchaseEmpties) : next;
          });
          setEdit(null); setQuery(""); setMessage(""); window.scrollTo(0, 0);
        }}>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm font-semibold">{active.returnable ? "Full crates" : active.packKind === "carton_cans" ? "Cartons received" : "Packs received"}<input className="mt-1 w-full" value={edit.crates} placeholder="0" inputMode="numeric"
              maxLength={10} pattern="[0-9]*" onChange={e => setEdit({ ...edit, crates: e.target.value })} /></label>
            <label className="text-sm font-semibold">{active.returnable ? "Cost per crate (₦)" : active.packKind === "carton_cans" ? "Cost per carton (₦)" : "Cost per pack (₦)"}<input className="mt-1 w-full" value={edit.cost} required inputMode="numeric"
              maxLength={9} pattern="[0-9]+" onChange={e => setEdit({ ...edit, cost: e.target.value })} /></label>
          </div>
          {active.returnable && !active.firstCatalogueId && active.bottlesPerCrate % 2 === 0 && <fieldset>
            <legend className="mb-1.5 text-sm font-semibold">Part of a crate</legend>
            <div className="flex gap-1.5">
              {["None", "¼", "½", "¾"].map((label, index) => {
                const bottles = active.bottlesPerCrate * index / 4;
                if (!Number.isInteger(bottles)) return null;
                const selected = loose === bottles;
                return <button key={label} type="button" aria-pressed={selected}
                  aria-label={index ? `${label} crate, ${bottles} bottles` : "No part crate"}
                  onClick={() => { setEdit({ ...edit, loose: bottles, ...(bottles ? {} : { outCrates: "", outBottles: "" }) }); setMessage(""); }}
                  className={`min-h-11 flex-1 rounded-lg border px-1 text-sm font-semibold ${selected ? "border-emerald-200 bg-emerald-50 text-emerald-950" : "border-stone-200 bg-white text-stone-700"}`}>
                  <span className={index ? "text-xl leading-none" : undefined}>{label}</span>
                </button>;
              })}
            </div>
          </fieldset>}
          {subtotal !== null && subtotal <= 999999999999 && <div className="flex items-center justify-between gap-3 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm text-emerald-950" aria-live="polite">
            <span><strong>{entryQuantity(edit, active)}</strong>{loose > 0 && <span className="block text-xs">{Number(edit.crates) * active.bottlesPerCrate + loose} bottles</span>}</span>
            <strong className="tabular-nums">{deliveryMoney(subtotal)}</strong>
          </div>}
          {alert}
          <button type="submit" disabled={subtotal === null || subtotal > 999999999999} className="primary min-h-12 w-full">{entered.has(edit.productId) ? "Update drink" : "Add to purchase"}</button>
          {entered.has(edit.productId) && <button type="button" className="secondary min-h-11 w-full"
            onClick={() => { setEntries(items => { const next = items.filter(item => item.productId !== edit.productId); return businessId ? next.map(resetPurchaseEmpties) : next; }); setEdit(null); setMessage(""); }}>Remove drink</button>}
        </form>
      </section>
    </div>;
  }

  function confirmEmpties(nextEntries = entries, usePool = false) {
    if (pending) return;
    const missing = businessId && fullReturnable.find(({ product }) => !nextEntries.find(line => line.productId === product.id)?.fullCratesOut?.trim());
    if (missing) { setMessage(`Enter how many full empties went out for ${missing.product.name}.`); return; }
    // A stocked cart’s established writer represents a fully matching
    // exchange by omission. Keep explicit zero, partial, pooled and planned
    // counts intact; keep the actual owner choice visible when going back.
    const legacyExactMatch = businessId && verified && !verified.items.some(({ product }) => product.firstCatalogueId);
    const reviewedEntries = legacyExactMatch ? nextEntries.map(line => {
      const item = fullReturnable.find(({ product }) => product.id === line.productId);
      return item && !item.product.purchaseOnly && Number(line.fullCratesOut) === item.crates
        && !(Number(line.returnedOut) > 0 || Number(line.swapOut) > 0)
        ? { ...line, fullCratesOut: undefined } : line;
    }) : nextEntries;
    setMessage("");
    start(async () => {
      const answer = await reviewStockPurchase(businessId, ownerId, reviewedEntries)
        .catch(() => ({ message: "Couldn’t check the empties. Try again." }));
      if ("message" in answer) { setMessage(answer.message); return; }
      setEntries(nextEntries);
      setPooledReview(usePool);
      setVerified(answer.draft);
      setRequestId(crypto.randomUUID());
      move("review");
    });
  }
  function changeOut(id: string, values: { outCrates?: string; fullCratesOut?: string; outBottles?: string; returnedOut?: string; swapOut?: string }) {
    setEntries(lines => lines.map(line => line.productId === id ? { ...line, ...values } : line));
    setMessage("");
  }

  let emptyView = verified;
  let emptyInputMessage = "";
  if (screen === "empties" && verified) {
    try { emptyView = reviewDelivery(entries, verified.items.map(item => item.product), true); }
    catch (error) { emptyInputMessage = error instanceof Error ? error.message : "Check the empty counts."; }
  }
  const emptiesShort = emptyView?.empties.reduce((sum, item) => sum + Math.max(0, item.used - item.before), 0) ?? 0;
  const breweryChoices = emptyView ? completeBreweryChoices(emptyView.items) : [];
  const canResolveWithChoice = !emptyInputMessage && breweryChoices.some(group => group.canUseAll && group.selected < group.required);
  function chooseBrewery(group: (typeof breweryChoices)[number], clear = false) {
    if (!clear && !group.canUseAll) return;
    setEntries(lines => lines.map(line => Object.hasOwn(group.quantities, line.productId)
      ? { ...line, returnedOut: clear ? "" : String(group.quantities[line.productId]) }
      : line));
    setMessage("");
  }
  const simpleEmpties = businessId !== null && !emptiesDetails;
  const fullReturnable = verified?.items.filter(({ product, crates }) => product.returnable && crates > 0) ?? [];
  const matchingCount = fullReturnable.reduce((count, { crates }) => count + crates, 0);
  const pooledGroups = pooledPurchaseGroups(fullReturnable);
  const willReplaceDetails = entries.some(line => Number(line.outCrates) > 0 || Number(line.outBottles) > 0 ||
    Number(line.swapOut) > 0 || (Number(line.fullCratesOut) || 0) > (Number(line.returnedOut) || 0));
  function confirmPooledEmpties() {
    if (!verified) return;
    try {
      const apportioned = applyPooledPurchaseCounts(entries, verified.items, pooledCounts);
      if (!apportioned.some(line => !!line.returnedOut)) {
        setMessage("Enter what went out, or choose None sent.");
        return;
      }
      confirmEmpties(apportioned, true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Check how many complete sets you sent.");
    }
  }
  function quickEmpties(mode: "none" | "matching" | "brewery") {
    const counts = new Map(fullReturnable.map(({ product, crates }) => [product.id, mode === "none" ? 0 : crates]));
    return entries.map(line => ({
      ...line, fullCratesOut: counts.get(line.productId)?.toString(),
      outCrates: undefined, outBottles: undefined, returnedOut: mode === "brewery" ? counts.get(line.productId)?.toString() : undefined, swapOut: undefined,
    }));
  }
  const brewery = fullReturnable[0]?.product.brewery;
  const wholeBrewery = brewery && fullReturnable.every(({ product }) =>
    product.brewery === brewery && (product.returnedSets ?? 0) >= matchingCount) ? brewery : undefined;
  let canConfirmBrewery = false;
  let matchingEmpties: Review["empties"] = [];
  if (screen === "empties" && simpleEmpties && matchingCount > 0 && verified && verified.loose === 0) {
    try {
      const checked = reviewDelivery(quickEmpties("matching"), verified.items.map(item => item.product));
      matchingEmpties = checked.empties;
    } catch { /* Show details instead of offering an unverified shortcut. */ }
    if (wholeBrewery) {
      try {
        reviewDelivery(quickEmpties("brewery"), verified.items.map(item => item.product));
        canConfirmBrewery = true;
      } catch { /* Do not infer a mixed or unsupported source. */ }
    }
  }
  if (screen === "empties" && emptyView) return <div className="space-y-4">
    <div aria-label="Purchase progress" className="flex items-center gap-2 text-xs font-semibold text-stone-600">
      <span className="text-emerald-900">2 of 3</span><span aria-hidden="true">·</span><span>Empties</span>
    </div>
    <section>
      <h2 className="text-xl font-extrabold">{simpleEmpties ? "Did you send empties?" : "What went out?"}</h2>
      {simpleEmpties ? <div className="mt-3 space-y-2">
        <p className="text-sm text-[var(--review-muted)]">Only count the crates or bottles the supplier took.</p>
        <button type="button" disabled={pending} className="secondary min-h-12 w-full justify-start" onClick={() => confirmEmpties(quickEmpties("none"))}>
          <CustomerIcon name="crate" className="size-4 opacity-50" /> None sent
        </button>
        {canConfirmBrewery && wholeBrewery && <button type="button" disabled={pending} className="secondary min-h-12 w-full justify-start"
          onClick={() => confirmEmpties(quickEmpties("brewery"))}>
          <CustomerIcon name="crate" className="size-4" /> Sent {matchingCount} complete {breweryLabels[wholeBrewery]} {matchingCount === 1 ? "set" : "sets"}
        </button>}
        {matchingEmpties.length > 0 && <div>
          <button type="button" disabled={pending} className="secondary min-h-12 w-full justify-start" aria-describedby="matching-empties-exact"
            onClick={() => confirmEmpties(quickEmpties("matching"))}>
            <CustomerIcon name="crate" className="size-4" /> Sent {matchingCount} matching {matchingCount === 1 ? "crate" : "crates"}
          </button>
          <p id="matching-empties-exact" className="mt-1 text-xs text-[var(--review-muted)]">{matchingEmpties.map(row => row.used + " × " + row.name).join(" · ")}</p>
        </div>}
        {pooledGroups.length > 0 && <details className="border-b border-[var(--rule)] pb-2">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
            <CustomerIcon name="crate" className="size-4" /> Count complete sets by brewery
          </summary>
          <p className="mb-2 text-xs text-[var(--review-muted)]">Use this for sets from the shared brewery balance only. For separately tracked crates or loose bottles, use Enter empties sent.</p>
          {pooledGroups.map(group => <label key={group.brewery} className="grid grid-cols-[1fr_auto] items-center gap-x-3 border-t border-[var(--rule)] py-2 text-sm">
            <span className="font-semibold">{group.label}<small className="block font-normal text-[var(--review-muted)]">Up to {group.max} for this purchase</small></span>
            <input aria-label={`${group.label} complete sets sent`} inputMode="numeric" placeholder="0" maxLength={10} disabled={pending}
              className="w-20! text-right tabular-nums" value={pooledCounts[group.brewery] ?? ""}
              onChange={event => { const value = event.target.value; setPooledCounts(current => ({ ...current, [group.brewery]: value })); setMessage(""); }} />
          </label>)}
          {willReplaceDetails && <p className="text-xs font-semibold text-amber-900">This replaces matching crates and loose empties you entered. Keep them in Enter empties sent if they also went out.</p>}
          <button type="button" className="primary mt-2 min-h-11 w-full" disabled={pending} onClick={confirmPooledEmpties}>
            {willReplaceDetails ? "Replace detailed counts and review" : "Review sets sent"}
          </button>
        </details>}
        <button type="button" disabled={pending} className="depot-flow-control min-h-11" onClick={() => { setEmptiesDetails(true); setMessage(""); }}>
          <CustomerIcon name="chevron" className="size-4" /> Enter empties sent
        </button>
      </div> : <>
      {businessId && <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3">
        <p className="text-sm text-[var(--review-muted)]">Enter 0 only where none went out.</p>
        <button type="button" disabled={pending} className="depot-flow-control min-h-11"
          onClick={() => { setEmptiesDetails(false); setMessage(""); }}>Change empties choice</button>
      </div>}
      {businessId && emptyView.items.filter(({ product, crates }) => product.returnable && crates > 0).map(({ product, crates, fullOut }) => {
        const entry = entered.get(product.id);
        const reservedNbSets = breweryChoices.find(group => group.brewery === "NB")?.selected ?? 0;
        const shortcut = !emptyInputMessage && mediumNbQuickSelection(product, crates, fullOut, reservedNbSets);
        return <div key={product.id} className="mt-2 grid grid-cols-[1fr_auto] items-center gap-x-3 border-b border-[var(--rule)] pb-2">
          <label className="mb-0 text-sm font-semibold" htmlFor={`purchase-out-${product.id}`}>{product.name} · Full empties sent</label>
          <input id={`purchase-out-${product.id}`} inputMode="numeric" maxLength={10} disabled={pending}
            className="w-20! text-right tabular-nums" value={entry?.fullCratesOut ?? ""}
            onChange={e => changeOut(product.id, { fullCratesOut: e.target.value, returnedOut: "", swapOut: "" })}
            />
          {product.purchaseOnly && product.brewery==="GN" && (product.returnedSets ?? 0)>0 && fullOut>0 && <small className="col-span-2 text-[var(--review-muted)]">
            If you sent complete Guinness returns instead of matching crates, choose that source below.
          </small>}
          {shortcut && <button type="button" className="depot-flow-control col-span-2 justify-self-start px-0 font-semibold"
            disabled={pending} onClick={() => changeOut(product.id, shortcut)}>
            <CustomerIcon name="crate" className="size-4" /> Use {crates} complete NB {crates === 1 ? "set" : "sets"}
          </button>}
        </div>;
      })}
      {emptyInputMessage ? <p className="mt-2 text-sm font-semibold text-amber-900" role="status">{emptyInputMessage}</p> :
        emptiesShort > 0 && !canResolveWithChoice && <p className="mt-2 text-sm font-semibold text-amber-900" role="status">{emptiesShort} still needed</p>}
      {breweryChoices.length > 0 && <div className="mt-3 space-y-2">
        {breweryChoices.map(group => <section key={group.brewery} aria-label={group.label}
          className="rounded-xl border border-[var(--rule)] bg-[var(--surface-soft)] p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h3 className="text-sm font-extrabold">{group.label}</h3>
            <p className="text-xs font-semibold tabular-nums">{group.available - group.selected} {group.selected ? "left after purchase" : "complete sets available"}</p>
          </div>
          {group.selected > 0 && <p className="mt-1 text-sm font-semibold" aria-live="polite">{group.selected} complete sets out</p>}
          {group.canUseAll && group.selected < group.required && <>
            <p className="mt-1 text-xs text-[var(--review-muted)]">Confirm the supplier took {group.required} complete sets.</p>
            <button type="button" disabled={pending || !!emptyInputMessage} className="primary mt-2 min-h-11 w-full"
              onClick={() => chooseBrewery(group)}>Use {group.required} complete {group.required===1 ? "set" : "sets"}</button>
          </>}
          {group.selected > 0 && <button type="button" disabled={pending} className="mt-1 min-h-9 text-xs font-semibold"
            onClick={() => chooseBrewery(group, true)}>Clear this selection</button>}
        </section>)}
      </div>}
      {!emptyInputMessage && !canResolveWithChoice && emptyView.empties.some(item => item.used > 0) && <ul className="mt-1 divide-y divide-[var(--rule)]" aria-label="Full crate exchanges">
        {emptyView.empties.filter(item => item.used > 0).map(item => <li key={item.id} className="flex items-center gap-3 py-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-800"><CustomerIcon name="crate" className="size-5" /></span>
          <span className="min-w-0 flex-1"><strong className="block">{item.name}</strong>
            <span className="text-sm text-stone-600">{item.before} available</span>
          </span>
          <strong className="shrink-0">{Math.min(item.before, item.used)} out
            {item.used > item.before && <span className="block text-xs text-amber-800">{item.used - item.before} short</span>}
          </strong>
        </li>)}
      </ul>}
      {(breweryChoices.length > 0 || emptyView.items.some(({ product, fullOut }) => (product.compatibleEmpty?.before ?? 0) > 0 && fullOut > 0)) && <details className="mt-3 rounded-xl border border-[var(--rule)] px-3">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Sent a different mix?</summary>
        <div className="pb-3">
      {emptyView.items.filter(({ product, fullOut }) => product.returnable && product.brewery && (product.returnedSets ?? 0) > 0 && fullOut > 0).map(({ product }) => (
        <label key={product.id} className="mt-3 block rounded-xl border border-stone-200 p-3 text-sm font-semibold">
          {product.name}: complete brewery sets sent
          <span className="mt-1 block text-xs font-normal text-stone-600">
            {product.returnedSets} {breweryLabels[product.brewery!]} sets available across all drinks. Enter only complete sets the supplier accepted.
          </span>
          <input className="mt-2 w-full" inputMode="numeric" placeholder="0" maxLength={10}
            value={entered.get(product.id)?.returnedOut ?? ""} onChange={e => changeOut(product.id, { returnedOut: e.target.value })} />
        </label>
      ))}
      {emptyView.items.filter(({ product, fullOut }) => (product.compatibleEmpty?.before ?? 0) > 0 && fullOut > 0).map(({ product }) => (
        <label key={product.id} className="mt-3 block rounded-xl border border-stone-200 p-3 text-sm font-semibold">
          {product.name}: {product.compatibleEmpty!.name} empties sent
          <span className="mt-1 block text-xs font-normal text-stone-600">
            {product.compatibleEmpty!.before} available. Enter only complete sets the supplier accepted.
          </span>
          <input className="mt-2 w-full" inputMode="numeric" placeholder="0" maxLength={10}
            value={entered.get(product.id)?.swapOut ?? ""} onChange={e => changeOut(product.id, { swapOut: e.target.value })} />
        </label>
      ))}
        </div>
      </details>}
      {!emptyInputMessage && (!businessId || fullReturnable.every(({ product }) => entered.get(product.id)?.fullCratesOut?.trim())) && emptyView.loose === 0 && emptyView.empties.length === 0 && <p className="mt-1 text-sm text-stone-600">No empties going out.</p>}
      {emptyView.items.filter(item => item.loose > 0).map(({ product, crates, loose }) => {
        const open = editEmpties.includes(product.id);
        const line = entered.get(product.id);
        return <div key={product.id} className="mt-3 space-y-3 border-b border-stone-200 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-stone-100 text-emerald-900">
              <CustomerIcon name="crate" className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <strong className="block text-sm">{product.name}</strong>
              <span className="text-xs text-stone-600">{purchaseQuantity(0, loose, product.bottlesPerCrate)}{crates ? " extra" : ""}</span>
            </div>
          </div>
          <div className="inline-flex max-w-full items-center gap-1 rounded-xl bg-stone-100 p-1" role="group" aria-label={`What went out for ${product.name}?`}>
            <button type="button" className={`min-h-10 rounded-lg px-4 text-sm font-semibold ${!open ? "bg-white text-emerald-950 shadow-sm" : "text-stone-600"}`}
              aria-pressed={!open} onClick={() => { setEditEmpties(visible => visible.filter(id => id !== product.id)); changeOut(product.id, { outCrates: "", outBottles: "" }); }}>
              None
            </button>
            <button type="button" className={`min-h-10 rounded-lg px-4 text-sm font-semibold ${open ? "bg-white text-emerald-950 shadow-sm" : "text-stone-600"}`}
              aria-pressed={open} onClick={() => setEditEmpties(visible => visible.includes(product.id) ? visible : [...visible, product.id])}>
              Enter counts
            </button>
          </div>
          {open && <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-semibold">{crates ? "Extra empty crates" : "Empty crates"}
              <input className="mt-1 w-full" inputMode="numeric" placeholder="0" maxLength={10} value={line?.outCrates ?? ""}
                onChange={e => changeOut(product.id, { outCrates: e.target.value })} />
            </label>
            <label className="text-xs font-semibold">Loose empty bottles
              <input className="mt-1 w-full" inputMode="numeric" placeholder="0" maxLength={10} value={line?.outBottles ?? ""}
                onChange={e => changeOut(product.id, { outBottles: e.target.value })} />
            </label>
          </div>}
        </div>;
      })}
      </>}
    </section>
    {alert}
    <div className="sticky sale-sticky-actions z-10 flex gap-2 rounded-xl bg-[var(--surface)] py-2">
      <button type="button" className="secondary min-h-12 min-w-12" aria-label="Back" disabled={pending} onClick={() => move("drinks")}>
        <CustomerIcon name="chevron" className="size-4 rotate-180" />
      </button>
      {!simpleEmpties && <button type="button" className="primary min-h-12 flex-1" disabled={pending} onClick={() => confirmEmpties()}>{pending ? "Checking…" : "Review purchase"}</button>}
    </div>
  </div>;

  if (screen === "review" && verified) return <div className="space-y-4">{tabs}
    <form className={panel} onSubmit={event => { event.preventDefault(); save(); }}>
      <label className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
        Purchase date <input type="date" required value={date} max={today} min="0001-01-01" disabled={pending || keep}
          onChange={e => setDate(e.target.value)} />
      </label>
      <ul className="divide-y divide-[var(--rule)]">
        {verified.items.map(({ product, crates, loose, cost, subtotal, returnedOut, swapOut }) => <li key={product.id} className="flex justify-between gap-3 py-3">
          <div className="min-w-0"><strong className="block">{product.name}</strong><p className="text-sm text-stone-600">{purchaseQuantity(crates, loose, product.bottlesPerCrate, product.returnable, product.packKind)} · {deliveryMoney(cost)}/{product.returnable ? "crate" : purchasePackageLabel(product.packKind ?? "pack_bottles")}</p>
            {(swapOut > 0 || (!pooledReview && returnedOut > 0)) && <p className="text-xs text-stone-600">
              {[swapOut ? `${swapOut} × ${product.compatibleEmpty!.name}` : "",
                returnedOut ? `${returnedOut} returned ${returnedOut === 1 ? "set" : "sets"}` : ""].filter(Boolean).join(" + ")} out
            </p>}
          </div>
          <strong className="shrink-0 tabular-nums">{deliveryMoney(subtotal)}</strong>
        </li>)}
      </ul>
      {pooledReview && <PurchaseBreweryEmpties groups={verified.returnedEmpties} />}
      <div className="my-3 flex items-baseline justify-between gap-2 rounded-xl bg-emerald-50 px-3 py-3 text-emerald-950">
        <span className="text-sm font-semibold">Total cost</span><strong className="text-xl tabular-nums">{deliveryMoney(verified.total)}</strong>
      </div>
      <p className="mb-4 text-sm text-stone-600">{[verified.crates ? `${verified.crates} crates in` : "", verified.packs ? `${verified.packs} packs in` : "", verified.loose ? `${verified.loose} loose bottles in` : "", verified.cratesOut ? `${verified.cratesOut} ${verified.lines.some(line => line.alternate_crates_out) ? "identified" : "matching"} empties out` : "", verified.returnsOut ? `${verified.returnsOut} returned ${verified.returnsOut === 1 ? "set" : "sets"} out` : "", verified.bottlesOut ? `${verified.bottlesOut} loose empties out` : "", !verified.cratesOut && !verified.returnsOut && !verified.bottlesOut ? "No empties out" : ""].filter(Boolean).join(" · ")}</p>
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
        <span className="min-w-0 flex-1 font-semibold">{productsById.get(item.productId)?.name}</span><span>{productsById.has(item.productId) ? entryQuantity(item, productsById.get(item.productId)!) : ""}</span><SaleIcon name="edit" className="size-4 shrink-0" />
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
        {visibleProducts.map(product => <li key={product.id}>
          <button type="button" className={rowClass}
            disabled={pending || (!entered.has(product.id) && entries.length >= 50)} onClick={() => changeDrink(product.id)}>
            <span aria-hidden="true" className="size-9 shrink-0 overflow-hidden rounded-lg"><ProductImage name={product.name} src={product.image} /></span>
            <span className="min-w-0 flex-1"><strong className="block text-sm">{product.name}</strong>
              <span className="text-xs text-stone-600">{entered.has(product.id) ? `${entryQuantity(entered.get(product.id)!, product)} added` : `${product.bottlesPerCrate} per ${product.returnable ? "crate" : purchasePackageLabel(product.packKind ?? "pack_bottles")}${product.firstCatalogueId ? "" : product.stock === 0 ? " · Out of stock" : ""}`}</span>
            </span>
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-900">
              <SaleIcon name={entered.has(product.id) ? "edit" : "plus"} className="size-4" />
            </span>
          </button>
        </li>)}
        {visibleFirst.map(product => <li key={product.id}>
          <button type="button" className={rowClass}
            disabled={entries.length > 0 || pending}
            onClick={() => setFirstCatalogue(product)}>
            <span aria-hidden="true" className="size-9 shrink-0 overflow-hidden rounded-lg"><ProductImage name={product.name} src={product.image} /></span>
            <span className="min-w-0 flex-1"><strong className="block text-sm">{product.name}</strong>
              <span className="text-xs text-stone-600">{entries.length ? "Finish the current purchase first" : `${product.firstPurchase?.units} per ${purchasePackageLabel(product.firstPurchase?.packKind)}`}</span>
            </span>
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-900">
              <SaleIcon name="plus" className="size-4" />
            </span>
          </button>
        </li>)}
      </ul>
      {matches.length === 0 && !first.length && !unavailable.length && <p className="py-3 text-sm text-stone-600">No matching drinks.</p>}
      {matches.length + first.length > visibleProducts.length + visibleFirst.length && !showAll &&
        <button type="button" className="depot-flow-control" onClick={() => setShowAll(true)}>Show all drinks</button>}
      {unavailable.length > 0 && <details key={query.trim() ? "searching" : "browsing"} className="mt-3" open={!!query.trim()}>
        <summary className="depot-flow-control cursor-pointer">Unavailable for purchase ({unavailable.length})</summary>
        <ul aria-label="Drinks unavailable for purchase">
          {unavailable.map(product => <li key={product.id} className={rowClass}>
            <span aria-hidden="true" className="size-9 shrink-0 overflow-hidden rounded-lg"><ProductImage name={product.name} src={product.image} /></span>
            <span className="min-w-0 flex-1"><strong className="block text-sm">{product.name}</strong>
              <span className="text-xs text-stone-600">Not available to record yet</span>
            </span>
          </li>)}
        </ul>
      </details>}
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
