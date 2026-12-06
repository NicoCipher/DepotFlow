"use client";

import { useId, useState, type FormEvent } from "react";
import { CustomerIcon } from "./customer-icon";
import type { ReceiptRow } from "@/domain/deposit-return-receipts";
import { planReturnReceiptMatches, previewReturnPlan, readReturnCounts, type ReturnCounts } from "@/domain/guided-deposit-return";

const money = (amount: number) => `₦${amount.toLocaleString("en-NG")}`;
const saleDate = (row: ReceiptRow) => new Intl.DateTimeFormat("en-NG", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
}).format(new Date(`${row.saleDate}T12:00:00Z`));
const quantity = (count: number, singular: string) => `${count} ${singular}${count === 1 ? "" : "s"}`;
const pieces = (crates: number, bottles: number) => [
  crates ? quantity(crates, "crate") : null,
  bottles ? quantity(bottles, "bottle") : null,
].filter(Boolean).join(" and ");

export function GuidedDepositReturn({ rows, moreReceipts }: { rows: ReceiptRow[]; moreReceipts: boolean }) {
  const id = useId();
  const [crates, setCrates] = useState("");
  const [bottles, setBottles] = useState("");
  const [counts, setCounts] = useState<ReturnCounts | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");
  const choices = (counts ? planReturnReceiptMatches(rows, counts) : []).map(plan => {
    const owed = pieces(
      plan.parts.reduce((n, p) => n + p.row.cratesStillOwed, 0),
      plan.parts.reduce((n, p) => n + p.row.bottlesStillOwed, 0),
    );
    const deposit = plan.parts.length === 1
      ? `${money(plan.row.unitAmount)} per ${plan.row.kind === "complete-set" ? "full crate" : plan.row.kind === "bare-crate" ? "crate" : "bottle"}`
      : `${money(plan.parts[0].row.unitAmount)} per crate · ${money(plan.parts[1].row.unitAmount)} per bottle`;
    return { plan, owed, deposit, label: JSON.stringify([plan.row.productName, saleDate(plan.row), deposit, owed]) };
  });
  const distinct = choices.filter(choice => choices.filter(other => other.label === choice.label).length === 1);
  const hasLookalikes = distinct.length !== choices.length;
  const choice = distinct.find(x => x.plan.key === selected);
  const row = choice?.plan.row;
  const preview = choice ? previewReturnPlan(choice.plan) : null;
  const unmatched = counts && !choices.length;
  const edit = () => { setCounts(null); setSelected(null); setError(""); };

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = readReturnCounts(crates, bottles);
    if ("error" in input) { setError(input.error); return; }
    const fitting = planReturnReceiptMatches(rows, input);
    setCounts(input);
    setError("");
    setSelected(fitting.length === 1 && !moreReceipts ? fitting[0].key : null);
  }

  if (!rows.some(x => x.cratesStillOwed > 0 || x.bottlesStillOwed > 0))
    return <p className="rounded-2xl border border-[var(--rule)] p-5 text-sm">
      {moreReceipts ? "No empties to match on this page." : "This customer has no empties left to return."}
    </p>;

  return (
    <section aria-labelledby={id + "-heading"} className="overflow-hidden rounded-[1.5rem] border border-[var(--rule)] bg-[var(--surface)] shadow-sm">
      {!counts || unmatched ? (
        <form onSubmit={review} className="grid gap-4 p-4 sm:gap-5 sm:p-6">
          <h2 id={id + "-heading"} className="text-lg font-extrabold tracking-tight">What came back?</h2>
          <div className="grid grid-cols-2 gap-3">
            {([
              ["Empty crates", "crate", crates, setCrates],
              ["Empty bottles", "bottle", bottles, setBottles],
            ] as const).map(([label, icon, value, setValue]) => (
              <label key={icon} className="grid min-w-0 gap-2 rounded-2xl bg-[var(--surface-soft)] p-3 text-sm font-bold">
                <span className="flex min-h-6 flex-wrap items-center gap-1.5">
                  <CustomerIcon name={icon} className="size-4 shrink-0 text-[var(--identity-accent)]" />{label}
                </span>
                <input className="min-h-12 min-w-0 w-full rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-3 text-xl font-bold tabular-nums"
                  inputMode="numeric" maxLength={9} placeholder="0" value={value}
                  onChange={e => { setValue(e.target.value); edit(); }} />
              </label>
            ))}
          </div>
          {error && <p role="alert" className="text-sm font-semibold text-[var(--text-danger,#b91c1c)]">{error}</p>}
          {unmatched && <p role="status" className="text-sm font-semibold">
            {moreReceipts ? "No sale on this page matches. Check the counts or try another page." : "No sale matches those counts. Check what came back."}
          </p>}
          <button className="primary flex min-h-12 w-full items-center justify-center gap-2" type="submit">
            Review return <CustomerIcon name="arrow" className="size-4" />
          </button>
        </form>
      ) : (
        <div className="grid gap-4 p-4 sm:gap-5 sm:p-6">
          <header className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 id={id + "-heading"} className="text-lg font-extrabold tracking-tight">Return summary</h2>
              <p className="text-sm text-[var(--review-muted)]">{pieces(counts.crates, counts.bottles)} returned</p>
            </div>
            <button type="button" className="depot-flow-control shrink-0 text-sm" onClick={edit}>Edit counts</button>
          </header>
          {!preview && (
            <fieldset className="grid min-w-0 gap-2">
              <legend className="mb-2 font-bold">Which sale was it?</legend>
              {moreReceipts && <p className="text-sm text-[var(--review-muted)]">More sales are on other pages.</p>}
              {hasLookalikes && <p role="status" className="rounded-xl bg-[var(--surface-soft)] p-3 text-sm">
                Some sales look the same. Don’t guess which one it was.
              </p>}
              {distinct.map(({ plan, deposit, owed }) => (
                <label key={plan.key} className="flex cursor-pointer items-center gap-3 rounded-xl border border-[var(--rule)] p-3">
                  <input type="radio" name={id + "-sale"} className="size-4 shrink-0" onChange={() => setSelected(plan.key)} />
                  <span className="min-w-0 flex-1">
                    <strong className="block break-words text-sm">{plan.row.productName}</strong>
                    <span className="block text-xs text-[var(--review-muted)]">{saleDate(plan.row)} · {owed} owed</span>
                  </span>
                  <span className="max-w-[42%] text-right text-xs font-semibold">{deposit}</span>
                </label>
              ))}
            </fieldset>
          )}
          {row && preview && (
            <div role="status" className="grid gap-2 rounded-2xl bg-[var(--surface-soft)] p-4">
              <p className="text-sm font-semibold text-[var(--review-muted)]">{row.productName} · {saleDate(row)}</p>
              <p className="text-xl font-extrabold tracking-tight">
                {preview.cratesStillOwed || preview.bottlesStillOwed
                  ? `${pieces(preview.cratesStillOwed, preview.bottlesStillOwed)} still owed`
                  : "Nothing left to return"}
              </p>
              <p className="text-sm">
                {preview.additionalCredit > 0
                  ? `Refund due once recorded: ${money(preview.additionalCredit)}`
                  : "No refund yet."}
              </p>
              {choices.length > 1 && <button type="button" className="depot-flow-control -ml-3 justify-self-start text-sm" onClick={() => setSelected(null)}>Change sale</button>}
            </div>
          )}
          <p className="text-xs text-[var(--review-muted)]">Preview only. Nothing saved.</p>
        </div>
      )}
    </section>
  );
}
