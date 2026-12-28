"use client";

import Link from "next/link";
import { useActionState, useMemo, useState, useSyncExternalStore } from "react";
import {
  recordBusinessOpeningCount,
  type OpeningCountState,
} from "@/app/businesses/[businessId]/stock/actions";
import { CustomerIcon } from "@/components/customer-icon";
import { depotDrinkDraftKey, eligibleDrinkChoices, parseSavedDrinkChoices } from "@/domain/depot-drink-draft";
import { isValidDrinkOpeningQuantity, parseOpeningQuantity } from "@/domain/opening-physical-count";
import type { AssortmentSetup } from "@/domain/business-assortment";

type Kind = "drink" | "crate" | "bottle";
type Line = { kind: Kind; resource: string };
type Item = { resource: string; label: string; pack?: number };
const initial: OpeningCountState = { message: "" };
const emptyDraft = () => null;
function watchSavedChoices(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener("pageshow", update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener("pageshow", update);
  };
}

export function SetupOpeningStockForm({
  businessId, ownerId, requestId, businessDate, setup, recorded, exactLooseCounts,
}: {
  businessId: string; ownerId: string; requestId: string; businessDate: string;
  exactLooseCounts: boolean; setup: AssortmentSetup; recorded: Line[];
}) {
  // Pin request identity and opening date to this mounted form. A Server
  // Action rerender after midnight must not silently replace either one.
  const [request, setRequest] = useState({ id: requestId, date: businessDate });
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [requestedKind, setKind] = useState<Kind>("drink");
  const [resource, setResource] = useState("");
  const [fullCrates, setFullCrates] = useState("");
  const [looseBottles, setLooseBottles] = useState("");
  const choose = (id: string) => {
    setResource(id);
    setFullCrates("");
    setLooseBottles("");
  };
  const raw = useSyncExternalStore(watchSavedChoices, () => {
    try { return localStorage.getItem(depotDrinkDraftKey(ownerId, businessId)); } catch { return null; }
  }, emptyDraft);
  const saved = useMemo(() => {
    const eligible = eligibleDrinkChoices(setup.catalogue.map(({ id }) => id),
      setup.configuredDrinks.map(({ catalogueId }) => catalogueId));
    try { return new Set(parseSavedDrinkChoices(raw, eligible)); } catch { return new Set<string>(); }
  }, [raw, setup.catalogue, setup.configuredDrinks]);
  const [state, action, pending] = useActionState(recordBusinessOpeningCount, initial);
  const receipt = state.receipt?.nextRequestId !== dismissed ? state.receipt : undefined;
  const counted = useMemo(() => {
    const known = new Set(recorded.map((r) => r.kind + ":" + r.resource));
    if (state.receipt) known.add(state.receipt.kind + ":" + state.receipt.resource);
    return known;
  }, [recorded, state.receipt]);
  const items: Record<Kind, Item[]> = {
    drink: setup.configuredDrinks.filter((p) =>
      p.active && p.packSize && Number.isInteger(p.packSize) && p.packSize > 0 && p.packSize <= 120 &&
      (!p.returnable || !!p.bottleType?.trim()) &&
      setup.crateTypes.some((c) => c.id === p.crateTypeId && c.pockets === p.packSize),
    ).map((p) => ({ resource: p.id, label: p.name, pack: p.packSize ?? undefined })),
    crate: setup.crateTypes.map((c) => ({
      resource: c.id,
      label: c.name + " · " + c.family + " · " + c.pockets + " pockets",
    })),
    bottle: Array.from(new Set(
      setup.configuredDrinks
        .filter((p) => p.active && p.returnable && p.bottleType)
        .map((p) => p.bottleType as string),
    )).sort().map((b) => ({ resource: b, label: b })),
  };
  const waiting = [
    ...setup.configuredDrinks.filter((p) => p.active && !items.drink.some((item) => item.resource === p.id))
      .map((p) => ({ id: p.id, name: p.name, note: "Packaging needs checking" })),
    ...setup.catalogue.filter((p) => saved.has(p.id))
      .map((p) => ({ id: p.id, name: p.name, note: "Setup not finished" })),
  ];
  const complete = (k: Kind) => items[k].filter((o) =>
    counted.has(k + ":" + o.resource)).length;
  const nextDrink = items.drink.find((item) => !counted.has("drink:" + item.resource));
  const drinksFinished = items.drink.length > 0 && !nextDrink && waiting.length === 0;
  const nextEmpty = drinksFinished
    ? (["crate", "bottle"] as const).find((category) => complete(category) < items[category].length)
    : undefined;
  const next = nextDrink ? "drink" : nextEmpty;
  const kind = drinksFinished ? requestedKind : "drink";
  const setupHref = saved.size
    ? `/businesses/${businessId}/drinks/catalogue?review=1`
    : `/businesses/${businessId}/drinks`;
  const nextLabel = next === "drink" ? "Count next drink" : next === "crate" ? "Count empty crates" : "Count empty bottles";
  const options = items[kind];
  const selectable = options.filter((o) => !counted.has(kind + ":" + o.resource));
  const selected = selectable.find((o) => o.resource === resource);
  const crates = parseOpeningQuantity(fullCrates);
  const loose = parseOpeningQuantity(looseBottles);
  const pack = selected?.pack ?? 0;
  const canCountDrink = crates !== null && loose !== null && isValidDrinkOpeningQuantity(crates, loose, pack)
    && (exactLooseCounts || loose < pack);
  const total = canCountDrink ? crates * pack + loose : null;

  if (receipt) {
    const unit = receipt.kind === "crate" ? "crate" : "bottle";
    return (
      <section aria-label="Saved starting count" className="grid gap-4 rounded-2xl border border-[var(--rule)] bg-white p-4 sm:p-5">
        <div className="flex items-start gap-3 rounded-xl bg-emerald-50 p-3 text-emerald-800" role="status">
          <CustomerIcon name="check" className="mt-0.5 size-5 shrink-0" />
          <div className="min-w-0">
            <h2 className="break-words font-extrabold">{receipt.name} counted</h2>
            <p className="text-sm">{receipt.total.toLocaleString("en-NG")} {unit}{receipt.total === 1 ? "" : "s"} saved</p>
            {receipt.split && (
              <p className="text-xs">{receipt.split.fullCrates} full {receipt.split.fullCrates === 1 ? "crate" : "crates"}
                {" · "}{receipt.split.looseBottles} loose {receipt.split.looseBottles === 1 ? "bottle" : "bottles"}</p>
            )}
          </div>
        </div>
        {next ? (
          <button type="button" className="primary flex min-h-12 w-full items-center justify-center gap-2" onClick={() => {
            setRequest({ id: receipt.nextRequestId, date: receipt.nextBusinessDate });
            setKind(next);
            choose(next === "drink" ? nextDrink?.resource ?? "" : "");
            setDismissed(receipt.nextRequestId);
          }}>
            {nextLabel}
            <CustomerIcon name="arrow" className="size-4" />
          </button>
        ) : (
          <Link className="primary flex min-h-12 items-center justify-center gap-2"
            href={waiting.length > 0 ? setupHref : `/businesses/${businessId}/drinks`}>
            {waiting.length > 0 ? "Finish drink setup" : "Back to setup checklist"}
            <CustomerIcon name="arrow" className="size-4" />
          </Link>
        )}
      </section>
    );
  }

  return (
    <section aria-label="Starting counts" className="rounded-2xl border border-stone-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] pb-3">
        <h2 className="flex items-center gap-2 text-sm font-extrabold">
          <CustomerIcon name={kind === "drink" ? "bottle" : kind === "crate" ? "crate" : "return"}
            className="size-5 shrink-0 text-emerald-800" />
          {kind === "drink" ? "Drinks" : kind === "crate" ? "Empty crates" : "Empty bottles"}
        </h2>
        <span className="text-xs font-semibold tabular-nums text-stone-600">
          {kind === "drink" && items.drink.length + waiting.length > 0
            ? `${complete("drink")} of ${items.drink.length + waiting.length} counted`
            : kind !== "drink" && items[kind].length > 0
              ? `${complete(kind)} of ${items[kind].length} counted` : "Nothing to count yet"}
        </span>
      </div>

      <form action={action} className="mt-4 space-y-4">
        <input type="hidden" name="business_id" value={businessId} />
        <input type="hidden" name="request_id" value={request.id} />
        <input type="hidden" name="business_date" value={request.date} />
        <input type="hidden" name="kind" value={kind} />
        {kind === "drink" ? (
          <>
            <input type="hidden" name="resource" value={selected?.resource ?? ""} />
            {!selected ? (
              <div className="space-y-3">
                {options.length > 0 && (
                  <ul className="grid gap-2" aria-label="Drinks selected for this depot">
                    {options.map((item) => {
                      const done = counted.has("drink:" + item.resource);
                      return (
                        <li key={item.resource}>
                          {done ? (
                            <div className="flex min-h-12 items-center gap-2 rounded-xl bg-stone-100 px-3 py-2 text-sm">
                              <CustomerIcon name="check" className="size-5 shrink-0 text-emerald-800" />
                              <strong className="min-w-0 flex-1 break-words">{item.label}</strong>
                              <span className="text-xs font-semibold text-emerald-800">Counted</span>
                            </div>
                          ) : (
                            <button type="button" onClick={() => choose(item.resource)} disabled={pending}
                              className="depot-focus-card flex min-h-14 w-full items-center gap-3 rounded-xl border px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2">
                              <span className="depot-focus-icon grid size-9 shrink-0 place-items-center rounded-lg">
                                <CustomerIcon name="bottle" className="size-5" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <strong className="block break-words text-sm">{item.label}</strong>
                                <span className="block text-xs text-stone-600">{item.pack} bottles per crate</span>
                              </span>
                              <CustomerIcon name="chevron" className="size-4 shrink-0" />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {!options.length && !waiting.length && (
                  <Link href={`/businesses/${businessId}/drinks/catalogue`} className="primary flex min-h-12 items-center justify-center gap-2">
                    Choose the drinks you sell <CustomerIcon name="arrow" className="size-4" />
                  </Link>
                )}
                {waiting.length > 0 && (
                  <div className="space-y-2 rounded-xl bg-stone-100 p-3">
                    <p className="flex items-center gap-2 text-sm font-bold">
                      <CustomerIcon name="attention" className="size-4 shrink-0 text-amber-800" /> Needs setup
                    </p>
                    <ul className="space-y-1 text-sm">
                      {waiting.map(({ id, name, note }) => (
                        <li key={id} className="flex flex-wrap justify-between gap-x-3">
                          <span className="break-words">{name}</span>
                          <span className="text-xs text-stone-600">{note}</span>
                        </li>
                      ))}
                    </ul>
                    <Link href={setupHref} className={nextDrink ? "depot-flow-control -ml-3" :
                      "primary flex min-h-12 items-center justify-center gap-2"}>
                      <CustomerIcon name="clipboard" className="size-4" /> Finish drink setup
                    </Link>
                  </div>
                )}
                {nextEmpty && (
                  <button type="button" className="primary flex min-h-12 w-full items-center justify-center gap-2"
                    onClick={() => { setKind(nextEmpty); choose(""); }}>
                    {nextLabel} <CustomerIcon name="arrow" className="size-4" />
                  </button>
                )}
                {drinksFinished && !nextEmpty && (
                  <>
                    <p className="text-sm text-stone-600">All starting counts are saved.</p>
                    <Link href={`/businesses/${businessId}/drinks`} className="primary flex min-h-12 items-center justify-center gap-2">
                      Back to setup checklist <CustomerIcon name="arrow" className="size-4" />
                    </Link>
                  </>
                )}
              </div>
            ) : (
              <>
                <div className="depot-identity-card flex flex-wrap items-center justify-between gap-x-3 rounded-xl border px-3 py-2">
                  <div className="min-w-0">
                    <h3 className="break-words font-extrabold">{selected.label}</h3>
                    <p className="text-xs text-stone-600">{pack} bottles per crate</p>
                  </div>
                  <button type="button" disabled={pending} className="depot-flow-control px-2"
                    onClick={() => choose("")}>Change drink</button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="opening-full-crates" className="text-sm font-semibold">Full crates</label>
                    <input id="opening-full-crates" name="full_crates" type="number" inputMode="numeric"
                      min={0} step={1} placeholder="0" value={fullCrates} required disabled={pending}
                      onChange={(e) => setFullCrates(e.target.value)} className="mt-2 w-full" />
                  </div>
                  <div>
                    <label htmlFor="opening-loose-bottles" className="text-sm font-semibold">Loose bottles</label>
                    <input id="opening-loose-bottles" name="loose_bottles" type="number" inputMode="numeric"
                      min={0} max={exactLooseCounts ? 2147483647 : pack - 1} step={1} placeholder="0" value={looseBottles} required disabled={pending}
                      onChange={(e) => setLooseBottles(e.target.value)} className="mt-2 w-full" />
                  </div>
                </div>
                <p className="text-xs leading-5 text-stone-600">Enter 0 only if you checked and found none.</p>
                <output className="block rounded-xl bg-stone-100 px-3 py-2 text-sm font-semibold" aria-live="polite">
                  {total !== null ? `Total: ${total.toLocaleString("en-NG")} ${total === 1 ? "bottle" : "bottles"}` :
                    !exactLooseCounts && loose !== null && loose >= pack ? "This depot can’t yet save a crate-sized loose count unchanged." :
                    crates !== null && loose !== null ? "This count is too large to save." :
                    "Enter both numbers to see the total."}
                </output>
              </>
            )}
          </>
        ) : (
          <>
            <p className="text-sm text-stone-600">Count only the empties here, not the ones customers owe.</p>
            <div>
              <label htmlFor="opening-stock-resource" className="block text-sm font-bold">
                {kind === "crate" ? "Which empty crate type?" : "Which empty bottle type?"}
              </label>
              <select id="opening-stock-resource" name="resource" required className="mt-2 min-h-12 w-full"
                value={resource} onChange={(e) => choose(e.target.value)} disabled={pending || selectable.length === 0}>
                <option value="">Choose one to count</option>
                {selectable.map((item) =>
                  <option key={item.resource} value={item.resource}>{item.label}</option>)}
              </select>
              {!options.length ? (
                <p className="mt-2 text-xs text-stone-600">
                  {kind === "crate" ? "No empty crate types to count yet." : "No returnable bottle types to count yet."}
                </p>
              ) : !selectable.length ? (
                <p className="mt-2 text-xs font-semibold text-emerald-800">
                  All selected items in this category are counted.
                </p>
              ) : null}
            </div>
            <div>
              <label htmlFor="opening-empty-quantity" className="text-sm font-semibold">
                {kind === "crate" ? "Empty crates in the depot" : "Empty bottles in the depot"}
              </label>
              <input key={kind + ":" + resource} id="opening-empty-quantity" name="quantity"
                type="number" inputMode="numeric" min={0} step={1}
                placeholder="0" required disabled={pending || !selected} className="mt-2 w-full" />
            </div>
            <p className="text-xs leading-5 text-stone-600">Enter 0 only if you checked and found none.</p>
          </>
        )}

        {state.message && (
          <p role="alert" className="rounded-xl bg-stone-100 p-3 text-sm text-stone-800">
            {state.message}
          </p>
        )}
        {(selected || kind !== "drink") && (
          <button className="primary min-h-12 w-full" disabled={pending || !selected || (kind === "drink" && !canCountDrink)}
            type="submit">
            {pending ? "Saving count…" : "Confirm starting count"}
          </button>
        )}
      </form>
      <p className="mt-3 text-xs leading-5 text-stone-600">
        You can save one starting count per item. Corrections need an adjustment.
      </p>
    </section>
  );
}
