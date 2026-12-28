import type { Brewery } from "@/domain/brewery-surplus-empty-stock";

export function PurchaseBreweryEmpties({ groups }: { groups: { brewery: Brewery; name: string; used: number }[] }) {
  if (!groups.length) return null;
  return <div className="border-t border-[var(--rule)] py-2 text-sm">
    <p className="mb-1 text-xs font-semibold text-[var(--review-muted)]">Complete sets sent</p>
    <ul aria-label="Complete sets sent" className="space-y-1">
      {groups.map(group => <li key={group.brewery} className="flex justify-between gap-2">
        <span>{group.name}</span><strong className="tabular-nums">{group.used} complete {group.used === 1 ? "set" : "sets"} out</strong>
      </li>)}
    </ul>
  </div>;
}
