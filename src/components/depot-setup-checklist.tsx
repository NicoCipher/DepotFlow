"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { parseSavedDrinkChoices, type SharedDrinkSelection } from "@/domain/depot-drink-draft";
import { DepotLaunchMeter } from "./depot-launch-progress";
import { depotLaunchProgress } from "@/domain/depot-launch-progress";
import { openingPilotProgress } from "@/domain/depot-opening-progress";
import type { BulkDrinkCount } from "@/domain/depot-bulk-counts";
import { prepriceAction, type PrepriceOpening } from "@/domain/depot-preprice";
import { resolveSetupHero, type SetupAction } from "@/domain/depot-setup-next";
import { CustomerIcon, type CustomerIconName } from "./customer-icon";
type SetupStatus = "Not started" | "Needs attention" | "Needs verification" | "In progress" | "Done" | "Balances later";

type Task = { icon: CustomerIconName; label: string; href?: string; summary: string; status: SetupStatus };

export type ChecklistDeviceDraft = { storageKey: string; startingStockReady?: boolean; shared?: SharedDrinkSelection | null; eligibleIds: string[]; reviewHref: string; canSetUpDrinks: boolean; preprice?: PrepriceOpening; businessBase?: string; countList?: BulkDrinkCount[]; emptyCratesCounted?: number; prices?: {saved:number; total:number} };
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
  action?: SetupAction | null;
  identity?: { name: string; progressKnown: boolean };
  deviceDraft?: ChecklistDeviceDraft;
}) {
  const local = useSyncExternalStore(subscribeToBrowserDraft, () => {
    if (!deviceDraft) return null;
    try { return localStorage.getItem(deviceDraft.storageKey) ?? ""; } catch { return null; }
  }, noClientDraft);
  const shared = deviceDraft?.shared;
  const raw = shared?.revision ? JSON.stringify(shared.ids) : local;
  let savedChoices: string[] = [];
  if (deviceDraft && raw) {
    try { savedChoices = parseSavedDrinkChoices(raw, deviceDraft.eligibleIds); } catch {
      // A corrupted local draft must not hide the normal setup action.
    }
  }
  const choiceCount = savedChoices.length;
  const draftActive = !!deviceDraft && choiceCount > 0;
  const countList = deviceDraft?.countList;
  const pilotBase = countList && deviceDraft?.businessBase;
  const pilotProgress = countList && deviceDraft ? openingPilotProgress(countList, raw, deviceDraft.eligibleIds) : null;
  const hasSavedCounts = (pilotProgress?.countedTotal ?? 0) > 0;
  const reviewRecovered = !!pilotBase && hasSavedCounts && !pilotProgress?.picked;
  const confirmShared = !!pilotBase && !!shared && !shared.revision && (hasSavedCounts || !!pilotProgress?.picked);
  const showCountList = pilotBase && pilotProgress && !pilotProgress.done &&
    (pilotProgress.picked > 0 || pilotProgress.countedTotal > 0);
  const showSharedEmpties = pilotBase && !confirmShared && pilotProgress?.done && deviceDraft?.emptyCratesCounted !== undefined;
  const emptyCount = deviceDraft?.emptyCratesCounted;
  const pricing = deviceDraft?.prices;
  const verifiedStartingStock = deviceDraft?.startingStockReady === true;
  const pricingDone = verifiedStartingStock || (!!pricing && pricing.total > 0 && pricing.saved === pricing.total);
  const sellingPricesNext = showSharedEmpties && emptyCount === 3;
  const stockDraftsSaved = Boolean(sellingPricesNext && pricingDone);
  const draftReviewHref = `${pilotBase}/opening?view=drafts`;
  const nextHeld = pilotBase && !confirmShared && pilotProgress?.done && emptyCount === undefined;
  const preprice = deviceDraft?.preprice;
  const guided = preprice && deviceDraft?.businessBase &&
    (preprice.step !== "drink" || savedChoices.includes(preprice.catalogueId))
    ? prepriceAction(preprice, deviceDraft.businessBase) : null;
  const hero = (confirmShared || reviewRecovered) ? {
    kind: "setup-drink-list" as const, mode: "action" as const, icon: "bottle" as const,
    label: confirmShared ? "Confirm drink choices" : "Review saved counts",
    href: `${pilotBase}/drinks/${confirmShared ? "catalogue" : "count-list"}`,
    description: confirmShared ? "Save one list for the depot so progress follows you to another device."
      : "These counts are already saved. You don’t need to count the drinks again.",
  } : showSharedEmpties && !sellingPricesNext ? {
    kind: "grouped-empties" as const, mode: "stock" as const, icon: "crate" as const,
    label: "Count returns",
    href: `${pilotBase}/drinks/opening-empties`,
    description: "Count complete returns, then any extra crates and bottles.",
  } : showCountList ? {
    kind: "drinks" as const, mode: "stock" as const, icon: "bottle" as const, label: "Count drinks",
    href: `${pilotBase}/drinks/count-list`,
    description: "Enter the amounts for your selected drinks together. Empties come later.",
  } : guided ? { ...guided, mode: "action" as const } :
    resolveSetupHero(action, draftActive, deviceDraft?.canSetUpDrinks ?? false);
  const pilotTasks: Task[] | null = pilotBase && pilotProgress ? [
    { icon: "bottle", label: "Select drinks", href: `${pilotBase}/drinks/catalogue`,
      status: pilotProgress.picked > 0 ? "Done" : pilotProgress.countedTotal > 0 ? "Needs verification" : "Not started",
      summary: pilotProgress.picked > 0 ? `${pilotProgress.picked} selected ${shared?.revision ? "for this depot" : "on this device"}.` :
        pilotProgress.countedTotal > 0 ? "Your saved counts are here. The drink list still needs confirmation." : "Choose the drinks you sell." },
    { icon: "bottle", label: "Count drinks", href: `${pilotBase}/drinks/count-list`,
      status: pilotProgress.done ? "Done" : pilotProgress.countedTotal > 0 ? "In progress" : "Not started",
      summary: pilotProgress.picked > 0 ? `${pilotProgress.countedPicked} of ${pilotProgress.picked} selected drinks counted.` :
        pilotProgress.countedTotal > 0 ? `${pilotProgress.countedTotal} drink counts saved.` : "Count the drinks you have on hand." },
    { icon: "crate", label: "Count returns",
      href: showSharedEmpties ? `${pilotBase}/drinks/opening-empties` : undefined,
      status: emptyCount === 3 ? "Done" : emptyCount ? "In progress" : nextHeld ? "Needs attention" : "Not started",
      summary: nextHeld ? "Not available yet. Your drink counts are saved." :
        emptyCount ? `${emptyCount} of 3 brewery return counts saved.` : "Count complete returns, extra crates and empty bottles." },
    ...(pricing ? [{icon:"money" as const,label:"Set prices",href:`${pilotBase}/drinks/opening-prices`,
      status:pricingDone?"Done" as const:pricing.saved?"In progress" as const:"Not started" as const,
      summary:verifiedStartingStock ? "Prices for starting stock are verified." : `${pricing.saved} of ${pricing.total} drinks priced.`}] : []),
    ...tasks.filter(task => task.label !== "Drinks & stock" && task.label !== "Empty crates & bottles" &&
      (!stockDraftsSaved || task.label !== "Review opening setup")).map(task =>
      shared?.revision && task.label === "Review opening setup" ?
        { ...task, label: "View saved progress", href: draftReviewHref,
          summary: "See what is saved and what still needs doing." } :
      stockDraftsSaved && task.label === "Customers & balances" && task.status !== "Needs verification" ?
        { ...task, label: "Customers", status: task.status === "Done" ? "Done" as const : "Balances later" as const,
          summary: "Add customers whenever you need to." } : task),
  ] : null;
  const visibleTasks = pilotTasks ?? tasks;
  const launch = verifiedStartingStock ? depotLaunchProgress([true, true, true, true], false, false) :
    pilotTasks ? depotLaunchProgress(
    [pilotProgress?.picked ? !!shared?.revision : false,
      !!pilotProgress?.done, emptyCount === 3, pricingDone], false, false) : null;
  const completed = visibleTasks.filter(({ status }) => status === "Done").length;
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
            {launch && identity.progressKnown ? <>
              <DepotLaunchMeter progress={launch} />
              {reviewRecovered && <p className="text-xs font-semibold text-[var(--review-muted)]">
                {`${pilotProgress?.countedTotal} drink ${pilotProgress?.countedTotal === 1 ? "count" : "counts"} saved`}
              </p>}
            </> : <>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
                <span className="text-stone-600">Setup progress</span>
                <strong className="tabular-nums">
                  {identity.progressKnown ? `${completed} of ${visibleTasks.length} complete` : "Progress unavailable"}
                </strong>
              </div>
              {identity.progressKnown && <div aria-hidden="true" className="flex gap-1">
                {visibleTasks.map(({ label, status }) => <span key={label}
                  className="depot-progress-segment h-1 flex-1 rounded-full" data-done={status === "Done"} />)}
              </div>}
            </>}
          </div>
        </div>
      )}
      <header>
        <h2 id="depot-setup-checklist" className="text-xl font-bold">Set up your depot</h2>
        <p className="text-sm text-stone-600">{stockDraftsSaved ? "Your counts and prices are saved. Review them before opening." : !launch && identity?.progressKnown && completed === visibleTasks.length
          ? "Setup complete. Your starting records are saved."
          : "See what’s left and return here as you finish each task."}</p>
      </header>
      {verifiedStartingStock ? (
        <section aria-label="Next setup step" className="grid gap-1 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4">
          <p className="text-xs font-semibold text-[var(--review-muted)]">Next step</p>
          <h3 className="font-extrabold">Post starting stock</h3>
          <p className="text-sm text-[var(--review-muted)]">Review the drinks and prices you already saved. This won’t open sales.</p>
          <Link href={`${deviceDraft?.businessBase}/opening?view=drafts`} className="primary mt-2 flex min-h-12 items-center justify-center gap-2">
            Review saved setup <CustomerIcon name="arrow" className="size-4" />
          </Link>
        </section>
      ) : sellingPricesNext ? (
        <section aria-label="Next setup step" className="grid gap-1 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4">
          <p className="text-xs font-semibold text-[var(--review-muted)]">{pricingDone ? "Review" : "Next step"}</p>
          <h3 className="font-extrabold">{pricingDone ? "Review starting stock" : "Set selling prices"}</h3>
          <p className="text-sm text-[var(--review-muted)]">{pricingDone
            ? "See what you counted and priced. Reviewing doesn’t start sales."
            : pricing ? "Add the cost and selling prices for the drinks you sell. Sales stay off."
            : "Not available yet. Your drink and return counts are saved."}</p>
          {pricingDone &&
            <Link href={draftReviewHref} className="primary mt-2 flex min-h-12 items-center justify-center gap-2">
              Review saved setup <CustomerIcon name="arrow" className="size-4" />
            </Link>}
          {pricing && !pricingDone && <Link href={`${pilotBase}/drinks/opening-prices`}
            className="primary mt-2 flex min-h-12 items-center justify-center gap-2">Set prices <CustomerIcon name="arrow" className="size-4" /></Link>}
        </section>
      ) : nextHeld ? (
        <section aria-label="Next setup step" className="grid gap-1 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4">
          <p className="text-xs font-semibold text-[var(--review-muted)]">Next step</p>
          <h3 className="font-extrabold">Count returns</h3>
          <p className="text-sm text-[var(--review-muted)]">Not available yet. Your drink counts are already saved.</p>
        </section>
      ) : hero.mode === "stock" || hero.mode === "action" || hero.mode === "setup-drinks" ? (
        <section aria-label="Next setup step"
          className="grid gap-2 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4">
          <div className="flex items-start gap-3">
            <span aria-hidden="true" className="depot-identity-icon grid size-9 shrink-0 place-items-center rounded-xl">
              <CustomerIcon name={hero.icon} className="size-5" />
            </span>
            <div>
              <p className="text-xs font-semibold text-[var(--review-muted)]">Next step</p>
              <h3 className="font-extrabold">{hero.kind === "drinks" ? "Drinks on hand" : hero.kind === "empties" ? "Empty crates and bottles" : hero.label}</h3>
              {hero.description && <p className="mt-1 text-sm text-[var(--review-muted)]">{hero.description}</p>}
            </div>
          </div>
          <Link href={hero.mode === "setup-drinks" ? (deviceDraft?.reviewHref ?? hero.href) : hero.href}
            className="primary flex min-h-12 items-center justify-center gap-2 text-center">
            {hero.label} <CustomerIcon name="arrow" className="size-4 shrink-0" />
          </Link>
        </section>
      ) : null}
      {!pilotTasks && draftActive && deviceDraft && (
        <div aria-label="Saved drink choices" className="grid gap-1 rounded-xl border border-[var(--rule)] p-3">
          <div className="flex items-start gap-3">
            <CustomerIcon name={hero.mode === "blocked" ? "attention" : "check"} className="mt-0.5 size-5 shrink-0" />
            <div>
              <h3 className="text-sm font-extrabold">
                {choiceCount} {choiceCount === 1 ? "drink choice" : "drink choices"} saved
              </h3>
              <p className="mt-1 text-sm text-[var(--review-muted)]">
                {hero.mode === "blocked"
                  ? "Waiting for DepotFlow to confirm packaging. You don’t need to pick your drinks again."
                  : "Saved on this device."}
              </p>
            </div>
          </div>
          <Link href={deviceDraft.reviewHref} className="depot-flow-control justify-self-start gap-2">
            Review saved choices <CustomerIcon name="chevron" className="size-4 shrink-0" />
          </Link>
        </div>
      )}
      <ul className="divide-y divide-stone-200 rounded-2xl border border-stone-200 bg-white">
        {visibleTasks.map(({ icon, label, href, summary, status }) => {
          if (!pilotTasks && draftActive && deviceDraft && icon === "bottle" && status === "Not started") {
            status = "In progress";
            summary = "Choices saved. Starting stock is still pending.";
            href = deviceDraft.reviewHref;
          }
          const done = status === "Done";
          const pending = status === "Not started" || status === "In progress" || status === "Balances later";
          const contents = (
              <>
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
                {href && <CustomerIcon name="chevron" className="size-4 shrink-0 self-center text-stone-600" />}
              </>
          );
          const layout = "flex min-h-16 items-start gap-3 rounded-lg p-3";
          return <li key={label}>{href ? <Link href={href} className={`${layout} hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-offset-[-3px]`}>{contents}</Link>
            : <div className={layout}>{contents}</div>}</li>;
        })}
      </ul>
    </section>
  );
}
