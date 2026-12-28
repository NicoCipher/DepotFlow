import { DepotFlowMark } from "@/components/depotflow-mark";

export function DepotMasthead({ name }: { name: string }) {
  return (
    <div data-depot-masthead="" className="flex min-w-0 items-center gap-3">
      <DepotFlowMark/>
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-[0.13em] text-emerald-800">DepotFlow</p>
        <p className="mt-0.5 break-words text-sm font-bold text-stone-900">{name}</p>
      </div>
    </div>
  );
}
