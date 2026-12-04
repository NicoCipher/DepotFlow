"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { parseSavedDrinkChoices } from "@/domain/depot-drink-draft";
import { CustomerIcon, type CustomerIconName } from "./customer-icon";
type SetupStatus = "Not started" | "Needs attention" | "Needs verification" | "In progress" | "Done";

type Task = { icon: CustomerIconName; label: string; href: string; summary: string; status: SetupStatus };

export type ChecklistDeviceDraft = { storageKey: string; eligibleIds: string[]; reviewHref: string; waitingForPackaging: boolean };
const noClientDraft = () => null;
function subscribeToBrowserDraft(check: () => void) {
  window.addEventListener("storage", check);
  window.addEventListener("pageshow", check);
  return () => {
    window.removeEventListener("storage", check);
    window.removeEventListener("pageshow", check);
  };
}

export function DepotSetupChecklist({ tasks, action, identity, deviceDraft }: {
  tasks: Task[];
  action?: { href: string; label: string } | null;
  identity?: { name: string; progressKnown: boolean };
  deviceDraft?: ChecklistDeviceDraft;
}) {
  const raw = useSyncExternalStore(subscribeToBrowserDraft, () => {
    if (!deviceDraft) return null;
    try { return localStorage.getItem(deviceDraft.storageKey); } catch { return null; }
  }, noClientDraft);
  let choiceCount = 0;
  if (deviceDraft && raw) {
    try { choiceCount = parseSavedDrinkChoices(raw, deviceDraft.eligibleIds).length; } catch {
      // A corrupted local draft must not hide the normal setup action.
    }
  }
  const draftActive = !!deviceDraft && choiceCount > 0;
  const completed = tasks.filter(({ status }) => status === "Done").length;
  return (
    <section aria-labelledby="depot-setup-checklist" className="grid gap-3">
      {identity && (
        <div className="depot-identity-card grid gap-3 rounded-2xl border p-4 sm:p-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="depot-identity-icon grid size-11 shrink-0 place-items-center rounded-xl">
              <CustomerIcon name="depot" className="size-6" />
            </span>
            <div className="min-w-0">
              <p className="depot-identity-eyebrow text-[10px] font-extrabold uppercase tracking-[0.16em]">Depot setup</p>
              <h1 className="mt-0.5 break-words text-[clamp(1.25rem,6vw,1.75rem)] font-extrabold leading-tight tracking-tight">{identity.name}</h1>
            </div>
          </div>
          <div className="depot-identity-progress grid gap-2 border-t pt-3">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
              <span className="text-stone-600">Setup progress</span>
              <strong className="tabular-nums">
                {identity.progressKnown ? `${completed} of ${tasks.length} complete` : "Progress unavailable"}
              </strong>
            </div>
            {identity.progressKnown && <div aria-hidden="true" className="flex gap-1">
              {tasks.map(({ label }, i) => <span key={label}
                className="depot-progress-segment h-1 flex-1 rounded-full" data-done={i < completed} />)}
            </div>}
          </div>
        </div>
      )}
      <header>
        <h2 id="depot-setup-checklist" className="text-xl font-bold">Set up your depot</h2>
        <p className="text-sm text-stone-600">{completed === tasks.length
          ? "Setup complete. Your starting records are saved."
          : "See what’s left and return here as you finish each task."}</p>
      </header>
      {draftActive ? (
        <section aria-label="Saved drink choices"
          className="grid gap-3 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4">
          <div className="flex items-start gap-3">
            <span className="depot-identity-icon grid size-9 shrink-0 place-items-center rounded-xl">
              <CustomerIcon name="check" className="size-5" />
            </span>
            <div>
              <h3 className="text-sm font-extrabold">
                {choiceCount} {choiceCount === 1 ? "drink choice" : "drink choices"} saved
              </h3>
              <p className="mt-1 text-xs font-semibold text-[var(--review-muted)]">On this device · {deviceDraft.waitingForPackaging ? "Waiting for packaging" : "Packaging to verify"}</p>
            </div>
          </div>
          <p className="text-sm leading-6 text-[var(--review-muted)]">
            Once packaging is confirmed for a drink, you can set its selling price and count what’s on hand.
          </p>
          <Link href={deviceDraft.reviewHref} className={deviceDraft.waitingForPackaging
            ? "depot-flow-control -ml-3 w-fit" : "primary flex min-h-12 items-center justify-center gap-2 text-center"}>
            {deviceDraft.waitingForPackaging && <CustomerIcon name="bottle" className="size-4" />}
            Review saved choices
            <CustomerIcon name={deviceDraft.waitingForPackaging ? "chevron" : "arrow"} className="size-4 shrink-0" />
          </Link>
        </section>
      ) : action && <Link href={action.href} className="primary flex min-h-12 items-center justify-center gap-2 text-center">
        {action.label}
        <CustomerIcon name="arrow" className="size-4 shrink-0" />
      </Link>}
      <ul className="divide-y divide-stone-200 rounded-2xl border border-stone-200 bg-white">
        {tasks.map(({ icon, label, href, summary, status }) => {
          if (draftActive && icon === "bottle" && status === "Not started") {
            status = "In progress";
            summary = "Choices saved. Pricing and starting stock are still pending.";
            href = deviceDraft.reviewHref;
          }
          const done = status === "Done";
          const pending = status === "Not started" || status === "In progress";
          return (
            <li key={label}>
              <Link href={href}
                className="flex min-h-16 items-start gap-3 rounded-lg p-3 hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-offset-[-3px]">
                <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-stone-100 text-emerald-700">
                  <CustomerIcon name={icon} className="size-[22px]" />
                </span>
                <span className="min-w-0 flex-1">
                  <strong className="block">{label}</strong>
                  <span className={"mb-0.5 mt-1 inline-flex items-center gap-1 text-xs font-semibold " +
                    (done ? "text-emerald-800" : pending ? "text-stone-600" : "text-amber-800")}>
                    <CustomerIcon name={done ? "check" : pending ? "history" : "attention"} className="size-3.5 shrink-0" />
                    {status}
                  </span>
                  <span className="block text-sm text-stone-600">{summary}</span>
                </span>
                <CustomerIcon name="chevron" className="size-4 shrink-0 self-center text-stone-600" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
