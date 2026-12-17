"use client";

// Disposable, synthetic preview only. No auth, API, payments, or real records.
import { useState, type FormEvent } from "react";
import { ReceiptDrinksTable } from "@/components/receipt-drinks-table";
import { reviewMixedRetailWholesaleCheckout } from "@/domain/exact-checkout-review";
import { findMixedCartLine, mixedCartLineRef, putMixedCartLine, removeMixedCartLine, type MixedCartLineRef } from "@/domain/mixed-sale-cart";
import { emptySaleDraft, reviewedLine, type DraftLine, type SaleProduct } from "@/domain/sale-builder";
import { mixedDepotDraftKey, packMixedDepotDrafts, unpackMixedDepotDrafts } from "@/domain/mixed-sale-draft-storage";
import { formatSaleTicketNaira } from "@/domain/sale-ticket-money";
import { prepareReviewedDepotSaleLines } from "@/domain/shared-depot-checkout";
import type { saveBusinessSale, checkBusinessSale } from "@/app/businesses/[businessId]/sales/actions";
import type { SaleSellingMode } from "@/domain/sale-pricing-choice";

const drink: SaleProduct = {
  id: "a7300000-0000-4000-9000-000000000041", name: "Test 33", size: null, image_url: null,
  bottles_per_crate: 20, full_crate_price: 8_000, half_crate_price: null,
  quarter_crate_price: null, bottle_price: 500, available: 21,
  crate_type_id: "a7300000-0000-4000-9000-000000000031",
  crate_type: { name: "NB", is_legacy: false, pocket_count: 20, empty_family: "nb" },
  bottles_returnable: true, bottle_type: "Test 33",
};

function quote(lines: DraftLine[], drink: SaleProduct) {
  return reviewMixedRetailWholesaleCheckout(lines.map(line => {
    const ref = mixedCartLineRef(line);
    if (ref.mode === "unconfirmed") throw new Error("Confirm the drink price.");
    return { productId: line.productId, mode: ref.mode, quantity: line.quantity };
  }), [drink]);
}
const labels = { retail: "Retail bottles", wholesale: "Wholesale crates" } as const;

type SignedWrite = {
  date: string;
  saveAction: typeof saveBusinessSale;
  checkAction: typeof checkBusinessSale;
};
const syntheticCustomer = "a7300000-0000-4000-9000-000000000051";
const syntheticRequest = "a7300000-0000-4000-9000-000000000191";

export default function MixedCartMobileFixture({ authenticatedScope, signedWrite }: {
  authenticatedScope?: { ownerId: string; businessId: string };
  signedWrite?: SignedWrite;
}) {
  const product = signedWrite ? {
    ...drink, size: "50cl", half_crate_price: 4_000, quarter_crate_price: 2_000,
    available: 40, bottle_type: "A return bottle",
    crate_type: { ...drink.crate_type!, empty_family: "NBL", name: "A return crate" },
  } : drink;
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [mode, setMode] = useState<SaleSellingMode>("retail");
  const [editing, setEditing] = useState<MixedCartLineRef>();
  const [value, setValue] = useState("1");
  const [error, setError] = useState("");
  const [review, setReview] = useState<ReturnType<typeof quote>>();
  const [pending, setPending] = useState(false);
  const [savedId, setSavedId] = useState("");
  const [saveResult, setSaveResult] = useState("");

  async function saveSynthetic() {
    if (!signedWrite || !authenticatedScope || !review || pending || lines.length !== 2) return;
    const prepared = prepareReviewedDepotSaleLines(
      lines.map(line => reviewedLine(line, product)), review,
    );
    setPending(true);
    try {
      const result = await signedWrite.saveAction({
        businessId: authenticatedScope.businessId, sessionOwnerId: authenticatedScope.ownerId,
        requestId: syntheticRequest, customerId: syntheticCustomer, businessDate: signedWrite.date,
        lines: prepared, paid: Number(review.totalKobo) / 100, paymentMethod: "cash",
        emptiesV2: { ...emptySaleDraft.emptiesV2, mode: "actual",
          cratesTaken: {[product.id]: "1"},
          returnedCrates: {[product.crate_type_id]: "1"},
          returnedBottles: {"A return bottle": "21"},
        },
      });
      if (result.kind === "saved") setSavedId(result.sale.id);
      setSaveResult(result.kind);
    } catch {
      setSaveResult("unknown");
    } finally {
      setPending(false);
    }
  }
  async function checkSynthetic() {
    if (!signedWrite || !authenticatedScope || pending) return;
    const result = await signedWrite.checkAction({
      businessId: authenticatedScope.businessId, requestId: syntheticRequest,
      sessionOwnerId: authenticatedScope.ownerId, close: false,
    });
    if (result.kind === "saved") setSavedId(result.saleId);
    setSaveResult(result.kind);
  }
  function testScope() {
    if (authenticatedScope) return { kind: "depot" as const, ...authenticatedScope };
    const area = new URL(window.location.href).searchParams.get("depot");
    return { kind: "depot" as const, ownerId: "fixture-owner",
      businessId: area === "other" ? "fixture-other-depot" : "fixture-depot" };
  }

  function storeTestDraft() {
    const scope = testScope();
    const key = mixedDepotDraftKey(scope);
    const raw = localStorage.getItem(key);
    const existing = unpackMixedDepotDrafts(scope, raw);
    if (existing.status === "held" ||
        (existing.status === "loaded" && existing.state.active?.saveUncertain)) {
      setError("Check the pending save before replacing this test draft.");
      return;
    }
    localStorage.setItem(key, packMixedDepotDrafts(scope, {
      version: 2, paused: [], active: {
        id: "a7300000-0000-4000-9000-000000000052", pausedAt: null, saveUncertain: false,
        draft: { ...emptySaleDraft, step: "drinks", lines },
      },
    }));
    setError("");
  }

  function restoreTestDraft() {
    const scope = testScope();
    const result = unpackMixedDepotDrafts(scope, localStorage.getItem(mixedDepotDraftKey(scope)));
    setError(result.status === "held" ? "Check the pending save before editing this test draft." :
      result.status === "missing" ? "No test draft for this depot." :
      result.state.active?.saveUncertain ? "Check the pending save before editing this test draft." : "");
    if (result.status === "loaded" && !result.state.active?.saveUncertain) {
      select("retail");
      setLines(result.state.active?.draft.lines ?? []);
    }
  }

  function select(next: SaleSellingMode, ref?: MixedCartLineRef) {
    const line = ref && findMixedCartLine(lines, ref);
    setMode(next);
    setEditing(ref);
    setValue(String(line ? (next === "retail" ? line.quantity.bottles : line.quantity.crates) : 1));
    setError("");
    setReview(undefined);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) <= 0)
        throw new Error("Enter a whole quantity.");
      const quantity = { crates: mode === "wholesale" ? Number(value) : 0,
        fraction: 0 as const, bottles: mode === "retail" ? Number(value) : 0 };
      const next = putMixedCartLine(lines, { productId: drink.id, priceMode: mode, confirmedPriceMode: mode, quantity }, product, (_, q) => {
        const one = reviewMixedRetailWholesaleCheckout([{ productId: drink.id, mode, quantity: q }], [product]).lines[0];
        return { totalBottles: one.totalBottles, lineTotal: Number(one.lineKobo) / 100 };
      }, editing);
      quote(next, product); // Same combined stock check as the checkout candidate.
      setLines(next);
      select(mode);
    } catch (e) { setError((e as Error).message); }
  }
  return <main style={{ maxWidth: 410, margin: "auto", padding: 12, fontFamily: "system-ui" }}>
    <h1>Mixed sale test</h1>
    <p>{product.name} · {product.available} bottles available</p>
    <div aria-label="Start a price line">
      <button type="button" onClick={() => select("retail")}>Select retail</button>
      <button type="button" onClick={() => select("wholesale")}>Select wholesale</button>
    </div>
    <form onSubmit={submit}>
      <label>{labels[mode]} <input inputMode="numeric" value={value} onChange={e => setValue(e.currentTarget.value)} /></label>
      <button type="submit">{editing ? "Update line" : "Add line"}</button>
    </form>
    <div>
      <button type="button" onClick={storeTestDraft}>Store test draft</button>
      <button type="button" onClick={restoreTestDraft}>Restore test draft</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <ul aria-label="Cart">
      {lines.map(line => {
        const ref = mixedCartLineRef(line);
        if (ref.mode === "unconfirmed") return null;
        const selected = ref.mode;
        return <li key={JSON.stringify(ref)}>
          <span>{labels[selected]}: {selected === "retail" ? line.quantity.bottles : line.quantity.crates}</span>{" "}
          <button type="button" onClick={() => select(selected, ref)}>Edit {selected}</button>
          <button type="button" onClick={() => {
            setLines(removeMixedCartLine(lines, ref));
            select(mode);
          }}>Remove {selected}</button>
        </li>;
      })}
    </ul>
    {lines.length > 0 && <button type="button" onClick={() => setReview(quote(lines, product))}>Review receipt</button>}
    {review && <ReceiptDrinksTable items={review.lines.map(line => ({
      name: product.name, total_bottles: line.totalBottles, bottles_per_crate: product.bottles_per_crate,
      whole_crates: line.quantity.crates, amount: Number(line.lineKobo) / 100,
    }))} total={Number(review.totalKobo) / 100} formatAmount={formatSaleTicketNaira} />}
    {signedWrite && review && <button type="button" disabled={pending} onClick={saveSynthetic}>Save synthetic checkout</button>}
    {signedWrite && <button type="button" disabled={pending} onClick={checkSynthetic}>Check synthetic checkout</button>}
    {signedWrite && saveResult && <p role="status">{saveResult}{savedId ? ` · ${savedId}` : ""}</p>}
  </main>;
}
