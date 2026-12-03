import Link from "next/link";
import { CustomerIcon, type CustomerIconName } from "./customer-icon";
type SetupStatus = "Not started" | "Needs attention" | "Needs verification" | "Done";

type Task = { icon: CustomerIconName; label: string; href: string; summary: string; status: SetupStatus };

export function DepotSetupChecklist({ tasks, action }: {
  tasks: Task[];
  action?: { href: string; label: string } | null;
}) {
  return (
    <section aria-labelledby="depot-setup-checklist" className="grid gap-3">
      <header>
        <h2 id="depot-setup-checklist" className="text-xl font-bold">Set up your depot</h2>
        <p className="text-sm text-stone-600">{tasks.every(({ status }) => status === "Done")
          ? "Setup complete. Your starting records are saved."
          : "See what’s left and return here as you finish each task."}</p>
      </header>
      {action && <Link href={action.href} className="primary flex min-h-12 items-center justify-center gap-2 text-center">
        {action.label}
        <CustomerIcon name="arrow" className="size-4 shrink-0" />
      </Link>}
      <ul className="divide-y divide-stone-200 rounded-2xl border border-stone-200 bg-white">
        {tasks.map(({ icon, label, href, summary, status }) => {
          const done = status === "Done";
          const pending = status === "Not started";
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
