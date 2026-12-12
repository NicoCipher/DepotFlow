"use client";

import { useId, useState } from "react";
import { CustomerIcon } from "@/components/customer-icon";
import { SaleIcon } from "@/components/sale-icon";
import { availablePackingOptions, validPackingSelection, type PackingOption,
  type PackingSelection } from "@/domain/packing-crate-selection";

export type PackingCrateControl = {
  options: readonly PackingOption[];
  selected: readonly PackingSelection[];
  onChange: (selected: PackingSelection[]) => void;
};

export function PackingCrateChoice({ options, selected, onChange, named, loose }:
  PackingCrateControl & { named: boolean; loose: number }) {
  const id = useId();
  const [expanded,setExpanded] = useState(false);
  const stock = availablePackingOptions(options);
  const hasSelection = selected.length > 0;
  const valid = validPackingSelection(selected,options,named,loose);
  if (!hasSelection && (!named || loose < 1 || !stock.length)) return null;
  const open = expanded || hasSelection;
  const count = selected.reduce((total,row) => total + row.quantity,0);
  function setQuantity(crateTypeId: string, quantity: number) {
    const next=selected.filter(row=>row.crateTypeId!==crateTypeId);
    if (quantity>0) next.push({crateTypeId,quantity});
    // Decreasing an invalid selection must always be possible. No automatic
    // selection or automatic removal when a draft or verified stock changes.
    onChange(next);
  }
  return <section aria-label="Carry crates" className="border-t border-[var(--rule)]">
    <button type="button" aria-expanded={open} aria-controls={id} disabled={hasSelection}
      className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-semibold"
      onClick={()=>setExpanded(!open)}>
      <span className="flex items-center gap-2"><CustomerIcon name="crate" className="size-5 shrink-0"/>
        {hasSelection ? `Taking ${count} ${count===1 ? "crate" : "crates"}` : "Taking a crate?"}
      </span>
      {!hasSelection && <SaleIcon name={open?"minus":"plus"} className="size-4 shrink-0"/>}
    </button>
    <div id={id} hidden={!open} className="space-y-1 pb-2">
      {valid ? stock.map(o=>{
        const q=selected.find(row=>row.crateTypeId===o.id)?.quantity ?? 0;
        return <div key={o.id} className="flex min-h-11 items-center justify-between gap-2 text-sm">
          <span className="min-w-0 break-words">{o.label}</span>
          <div className="flex shrink-0 items-center gap-1">
            {q>0&&<><button type="button" aria-label={`Remove one ${o.label}`} className="grid size-11 place-items-center" onClick={()=>setQuantity(o.id,q-1)}><SaleIcon name="minus" className="size-4"/></button>
            <span className="min-w-4 text-center tabular-nums" aria-label={`${q} selected`}>{q}</span></>}
            <button type="button" aria-label={`Add one ${o.label}`} className="grid size-11 place-items-center disabled:opacity-40"
              disabled={q>=o.available || count>=loose} onClick={()=>setQuantity(o.id,q+1)}><SaleIcon name="plus" className="size-4"/></button>
          </div>
        </div>
      }):<div className="flex flex-wrap items-center justify-between gap-1 text-sm">
        <p role="status">The crate selection needs checking.</p>
        <button type="button" className="min-h-11 font-semibold underline" onClick={()=>{ onChange([]); setExpanded(true); }}>Clear crate selection</button>
      </div>}
    </div>
  </section>;
}
