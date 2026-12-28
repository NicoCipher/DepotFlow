import { launchStepLabels, type DepotLaunchProgress } from "@/domain/depot-launch-progress";
import { CustomerIcon } from "./customer-icon";

export function DepotLaunchMeter({ progress }: { progress: DepotLaunchProgress }) {
  return <div className="grid gap-2">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
      <span className="text-stone-600">Setup progress</span>
      <strong className="tabular-nums">{progress.completed} of {launchStepLabels.length} complete</strong>
    </div>
    <div role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={launchStepLabels.length}
      aria-valuenow={progress.completed} aria-valuetext={`${progress.completed} of ${launchStepLabels.length} complete`}
      className="flex gap-1">
      {progress.done.map((done, index) => <span key={launchStepLabels[index]} aria-hidden="true"
        className="depot-progress-segment h-1 flex-1 rounded-full" data-done={done} />)}
    </div>
  </div>;
}

export function DepotLaunchMilestones({ progress, returnsStatus }: {
  progress: DepotLaunchProgress;
  returnsStatus: "ready" | "posted" | "blocked" | "unavailable";
}) {
  const notes = [
    "Your drink counts and prices are in Stock.",
    returnsStatus === "posted" ? "Saved returns were posted. Anything kept separate is shown in Stock."
      : returnsStatus === "ready" ? "Review and post your saved counts in Stock."
      : "Posting isn’t available yet. Your counts are still saved.",
    "Sales are still locked. Posting inventory doesn’t open checkout.",
  ];
  return <ol aria-label="Remaining setup steps" className="divide-y divide-[var(--rule)]">
    {launchStepLabels.slice(4).map((label, index) => {
      const done = progress.done[index + 4];
      return <li key={label} className="flex items-start gap-3 py-2.5">
        <CustomerIcon name={done ? "check" : "attention"} className={`mt-0.5 size-4 shrink-0 ${done ? "text-emerald-700" : "text-amber-800"}`} />
        <div>
          <p className="text-sm font-bold">{label} <span className="font-normal text-stone-600">· {done ? "Done" : index === 2 ? "Locked" : "Pending"}</span></p>
          <p className="text-xs leading-5 text-[var(--review-muted)]">{notes[index]}</p>
        </div>
      </li>;
    })}
  </ol>;
}
