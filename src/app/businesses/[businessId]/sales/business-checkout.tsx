"use client";

import { SaleFeedback } from "@/components/sale-feedback";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState, useSyncExternalStore } from "react";
import type { AccountReceipt } from "@/domain/account-receipt";
import type { CheckoutDepositRates, SavedDeposit } from "@/domain/checkout-deposit";
import { isUuid } from "@/domain/ids";
import { formatNaira } from "@/domain/products";
import type { SaleCatalog } from "@/domain/sale-builder";
import { checkBusinessSale, saveBusinessSale } from "./actions";
import { BusinessSaleForm } from "./business-sale-form";

const eventName = "depotflow-checkout-request";
const unavailable = "storage-unavailable";
const serverSnapshot = () => undefined;
type Status = Awaited<ReturnType<typeof checkBusinessSale>>;
type Inputs = Omit<Parameters<typeof saveBusinessSale>[0], "requestId" | "sessionOwnerId">;
type Amounts = { total: number; paid: number; owing: number; deposit?: SavedDeposit; account?: AccountReceipt };
type Observation = { id: string; status: Status; note?: string; amounts?: Amounts };

function snapshot(key: string): string | null {
  try {
    const id = localStorage.getItem(key);
    return id === null || isUuid(id) ? id : unavailable;
  } catch {
    return unavailable;
  }
}

function publish() {
  window.dispatchEvent(new Event(eventName));
}

export function BusinessCheckout({ businessId, sessionOwnerId, form }: {
  businessId: string; sessionOwnerId: string;
  form?: { businessDate: string; catalog: SaleCatalog; depositRates: CheckoutDepositRates | null; optionalEmptiesChoices?: boolean };
}) {
  // Persist only a random request reference per account/depot, never the
  // checkout details. Web Locks serialize claiming the reference across tabs.
  const key = `depotflow:checkout:v1:${sessionOwnerId}:${businessId}`;
  const subscribe = useCallback((notify: () => void) => {
    function onStorage(e: StorageEvent) { if (e.key === key || e.key === null) notify(); }
    window.addEventListener("storage", onStorage);
    window.addEventListener(eventName, notify);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(eventName, notify);
    };
  }, [key]);
  const getSnapshot = useCallback(() => snapshot(key), [key]);
  const id = useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);
  const router = useRouter();
  const [observation, setObservation] = useState<Observation>();
  const [inFlight, setInFlight] = useState<string>();
  const [checking, setChecking] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [revision, setRevision] = useState(0);
  const [storageError, setStorageError] = useState(false);

  async function changeReference(expected: string | null, next: string | null) {
    if (!navigator.locks) throw Error("Browser does not support coordinated sales");
    const changed = await navigator.locks.request(key, () => {
      if (snapshot(key) !== expected) return false;
      if (next) localStorage.setItem(key, next);
      else localStorage.removeItem(key);
      return snapshot(key) === next;
    });
    publish();
    return changed;
  }

  async function submit(input: Inputs): Promise<string | null> {
    let requestId: string;
    try {
      requestId = crypto.randomUUID();
      if (!await changeReference(null, requestId)) {
        return "Another sale needs to be checked before you can record a new one.";
      }
    } catch {
      return "This browser could not safely store the sale reference. Nothing was submitted.";
    }
    setInFlight(requestId);
    setConfirmClose(false);
    try {
      const outcome = await saveBusinessSale({ ...input, requestId, sessionOwnerId });
      if (outcome.kind === "rejected") {
        // The database confirmed the original request was fenced before any sale.
        if (await changeReference(requestId, null)) return outcome.message;
      } else if (outcome.kind === "saved") {
        setObservation({ id: requestId, status: { kind: "saved", saleId: outcome.sale.id }, amounts: outcome.sale });
      } else {
        setObservation({ id: requestId, status: { kind: "unknown" }, note: outcome.message });
      }
    } catch {
      setObservation({ id: requestId, status: { kind: "unknown" } });
    } finally {
      setInFlight(undefined);
    }
    return null;
  }

  async function check(requestId: string, close: boolean) {
    setChecking(true);
    try {
      const status = await checkBusinessSale({ businessId, requestId, sessionOwnerId, close });
      setObservation({ id: requestId, status, ...(status.kind==="saved"?{amounts:status.amounts}:{}) });
    } catch {
      setObservation({ id: requestId, status: { kind: "unavailable" } });
    } finally {
      setConfirmClose(false);
      setChecking(false);
    }
  }

  async function continueCheckout(requestId: string) {
    setStorageError(false);
    try {
      if (!await changeReference(requestId, null)) return;
      setObservation(undefined);
      setConfirmClose(false);
      setRevision(r => r + 1);
      router.refresh();
    } catch {
      setStorageError(true);
    }
  }

  const current = observation?.id === id ? observation : undefined;
  const status = current?.status;
  return <>
    {id === unavailable && <SaleFeedback title="Checkout reference unavailable" tone="warning">
      <p>This browser cannot access its checkout reference. Don’t enter the sale again. Use the original browser profile or ask your depot operator to reconcile the sale.</p>
    </SaleFeedback>}
    {id && id !== unavailable && <section aria-label="Last sale status" className="space-y-3 rounded-xl bg-stone-100 p-4">
      {inFlight === id ? <p role="status">Recording sale…</p> : status?.kind === "saved" ? <>
        <p className="font-bold" role="status">Sale recorded</p>
        {current?.amounts && <dl className="grid gap-2 rounded-xl bg-[var(--surface)] p-3 text-sm">
          <div className="flex justify-between gap-2"><dt>Drinks paid</dt><dd className="font-bold">{formatNaira(current.amounts.paid)}</dd></div>
          {current.amounts.account && <div className="flex justify-between gap-2"><dt>Paid toward previous balance</dt><dd className="font-bold">{formatNaira(current.amounts.account.paidOld)}</dd></div>}
          {current.amounts.deposit && <div className="flex justify-between gap-2"><dt>Refundable deposit</dt><dd className="font-bold">{formatNaira(current.amounts.deposit.amount)}</dd></div>}
          <div className="flex justify-between gap-2"><dt>Drinks still owed</dt><dd className="font-bold">{formatNaira(current.amounts.owing)}</dd></div>
        </dl>}
        <Link className="primary inline-flex min-h-11 items-center" href={`/businesses/${businessId}/sales/${status.saleId}/receipt`}>
          {current?.amounts?.deposit ? "View receipt" : "View and share receipt →"}
        </Link>
        <button type="button" className="secondary min-h-11" onClick={() => void continueCheckout(id)}>Start another sale</button>
      </> : status?.kind === "closed" ? <>
        <SaleFeedback title="Original attempt closed" tone="status">
          <p>Sale was not saved. The original request is closed and cannot save later.</p>
          <p>If you already took payment, don’t collect it twice.</p>
        </SaleFeedback>
        <button type="button" className="secondary min-h-11" onClick={() => void continueCheckout(id)}>Start another sale</button>
      </> : <>
        <SaleFeedback title="Check the last sale before recording another" tone="warning">
          <p>{current?.note ?? (status?.kind === "unavailable"
            ? "Could not verify this sale. Sign in to the same depot account and check again."
            : "No receipt confirmed yet. The original request might still save.")}</p>
          <p>Don’t enter the sale again or collect payment twice.</p>
        </SaleFeedback>
        <button type="button" className="secondary min-h-11" disabled={checking} onClick={() => void check(id, false)}>Check sale status</button>
        {status?.kind === "unknown" && (confirmClose ? <div className="space-y-2">
          <p>If there’s no saved receipt, this stops the original request from saving later. If it already saved, you’ll get the original receipt.</p>
          <button type="button" className="secondary min-h-11" disabled={checking} onClick={() => void check(id, true)}>Confirm close if not saved</button>
          <button type="button" className="quiet-link min-h-11" disabled={checking} onClick={() => setConfirmClose(false)}>Keep checking</button>
        </div> : <button type="button" className="quiet-link min-h-11" disabled={checking} onClick={() => setConfirmClose(true)}>Close if not saved</button>)}
      </>}
      {storageError && <SaleFeedback title="Checkout is still paused on this device">
        <p>Could not clear the finished reference. Use the existing sale status before trying again.</p>
      </SaleFeedback>}
    </section>}
    {form && <div hidden={id !== null}>
      <BusinessSaleForm key={revision} businessId={businessId} {...form} onSubmit={submit} />
    </div>}
  </>;
}
