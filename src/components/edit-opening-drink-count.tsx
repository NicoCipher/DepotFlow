"use client";
import { useActionState, useState } from "react";
import { correctBulkDrinkCount } from "@/app/businesses/[businessId]/drinks/count-list/actions";
import type { BulkDrinkCount } from "@/domain/depot-bulk-counts";

function CorrectionForm({ row, label, businessId, pack, unit, close }: {
  row: BulkDrinkCount; label: string; businessId: string; pack: string; unit: string; close: () => void;
}) {
  const [state, submit, pending] = useActionState(correctBulkDrinkCount, { message: "" });
  const [full, setFull] = useState(String(row.fullCrates ?? ""));
  const [loose, setLoose] = useState(String(row.looseBottles ?? ""));
  return (
    <form action={submit} aria-label={`Edit ${label} count`} className="mt-3 space-y-3">
      <input type="hidden" name="business" value={businessId} />
      <input type="hidden" name="drink" value={row.catalogueId} />
      <input type="hidden" name="revision" value={row.editRevision ?? ""} />
      <div className={row.pockets !== null ? "grid grid-cols-2 gap-3" : ""}>
        {row.pockets !== null && <label className="text-sm">Full {pack}s
          <input name="full" type="number" inputMode="numeric" min={0} max={2147483647} step={1} required value={full} onChange={e => setFull(e.target.value)} className="w-full" />
        </label>}
        <label className="text-sm">{row.pockets === null ? "Total bottles or cans" : `Loose ${unit}s`}
          <input name="loose" type="number" inputMode="numeric" min={0} max={2147483647} step={1} required value={loose} onChange={e => setLoose(e.target.value)} className="w-full" />
        </label>
      </div>
      {state.message && <p role="alert" className="text-sm text-red-700">{state.message}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button className="primary min-h-11" disabled={pending || state.stale}>{pending ? "Saving…" : "Save correction"}</button>
        {state.stale
          ? <button type="button" className="depot-flow-control" onClick={() => window.location.reload()}>Reload count</button>
          : <button type="button" className="depot-flow-control" disabled={pending} onClick={close}>Cancel</button>}
      </div>
    </form>
  );
}

export function EditOpeningDrinkCount({ row, label, businessId, pack, unit }: {
  row: BulkDrinkCount; label: string; businessId: string; pack: string; unit: string;
}) {
  const [open, setOpen] = useState(false);
  if (!row.editRevision) return null;
  return open
    ? <CorrectionForm row={row} label={label} businessId={businessId} pack={pack} unit={unit} close={() => setOpen(false)} />
    : <button type="button" aria-label={`Edit count for ${label}`} className="depot-flow-control mt-2" onClick={() => setOpen(true)}>Edit count</button>;
}
