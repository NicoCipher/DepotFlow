"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { breweries, breweryLabels, type BreweryCounts, type SurplusReturn } from "@/domain/brewery-surplus-empty-stock";
import { saveBrewerySurplus } from "./actions";

const shortDate = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
function returnDateLabel(date: string) {
  const time = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(time) ? shortDate.format(time) : date;
}

export function BrewerySurplusForm({ businessId, actorId, returns }: { businessId: string; actorId: string; returns: SurplusReturn[] }) {
  const router = useRouter();
  const [receiptId, setReceiptId] = useState("");
  const [posted, setPosted] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const available = returns.filter((entry) => !posted.includes(entry.requestId));
  const selected = available.find((entry) => entry.requestId === receiptId);
  return <div className="border-t border-[var(--rule)] pt-3">
    {feedback && <p role={feedback.ok ? "status" : "alert"} className="mb-3 text-sm font-semibold">{feedback.text}</p>}
    {available.length ? <form key={receiptId} className="grid gap-4" onSubmit={(event) => {
      event.preventDefault();
      if (pending || !selected) return;
      const values = new FormData(event.currentTarget);
      const counts: BreweryCounts = {};
      for (const brewery of breweries) {
        const raw = values.get(brewery);
        if (typeof raw === "string" && raw !== "" && raw !== "0") {
          if (!/^[1-9][0-9]{0,3}$/.test(raw) || Number(raw) > (selected.complete[brewery] ?? 0)) {
            setFeedback({ ok: false, text: "Enter a whole count no higher than the sets returned." });
            return;
          }
          counts[brewery] = Number(raw);
        }
      }
      if (!Object.keys(counts).length) {
        setFeedback({ ok: false, text: "Enter at least one complete set left over." });
        return;
      }
      if (values.get("notCounted") !== "on") return;
      setFeedback(null);
      startTransition(async () => {
        const result = await saveBrewerySurplus(businessId, actorId, selected.requestId, counts)
          .catch(() => ({ ok: false as const, message: "Couldn’t confirm the save. Try again with the same numbers." }));
        if (!result.ok) {
          setFeedback({ ok: false, text: result.message });
          return;
        }
        setPosted((rows) => [...rows, selected.requestId]);
        setFeedback({ ok: true, text: "Surplus added to empty stock." });
        setReceiptId("");
        router.refresh();
      });
    }}>
      <div className="grid gap-1">
        <label htmlFor="surplus-return" className="text-sm font-semibold">Saved return</label>
        <select id="surplus-return" required value={receiptId} disabled={pending} onChange={(event) => { setFeedback(null); setReceiptId(event.target.value); }}
          className="min-h-11 w-full rounded-xl border border-[var(--rule)] bg-[var(--surface-soft)] px-3 text-base">
          <option value="">Choose a return</option>
          {available.map((entry, index) => <option key={entry.requestId} value={entry.requestId}>
            {entry.customer} · {returnDateLabel(entry.date)}{available.some((other, j) => j !== index &&
                  other.customer === entry.customer && other.date === entry.date) ? ` · Return ${index + 1}` : ""}
          </option>)}
        </select>
      </div>
      {selected && <>
        <fieldset disabled={pending} className="grid gap-3">
          <legend className="mb-2 text-sm font-bold">Complete sets left over</legend>
          {breweries.map((brewery) => selected.complete[brewery] ? <div key={brewery}
            className="grid grid-cols-[minmax(0,1fr)_4.5rem] items-center gap-2 border-b border-[var(--rule)] py-2">
            <label htmlFor={`surplus-${brewery}`} className="text-sm font-semibold">{breweryLabels[brewery]}
              <span className="block text-xs font-normal text-[var(--review-muted)]">{selected.complete[brewery]} received</span>
            </label>
            <input id={`surplus-${brewery}`} name={brewery} inputMode="numeric" pattern="[0-9]{1,4}" maxLength={4} placeholder="0"
              aria-label={`${breweryLabels[brewery]} surplus sets`}
              className="min-h-11 w-full rounded-lg border border-[var(--rule)] bg-[var(--surface-soft)] px-2 text-right text-base tabular-nums" />
          </div> : null)}
          <div className="flex min-h-11 items-center gap-3">
            <input id="surplus-not-counted" type="checkbox" name="notCounted" required className="size-5 shrink-0" />
            <label htmlFor="surplus-not-counted" className="text-sm">These sets aren’t already counted in stock.</label>
          </div>
        </fieldset>
        <button type="submit" disabled={pending} className="primary min-h-11 w-full">
          {pending ? "Adding…" : "Add to empty stock"}
        </button>
      </>}
    </form> : <p className="text-sm">No other saved returns with complete sets to review.</p>}
  </div>;
}
