"use client";

import type { IssuedCrateSelection } from "@/domain/depot-issued-crate-checkout";
import type { BareCrateReceiptLine } from "@/domain/depot-bare-crate-recovery";

export function CheckoutBareCratePicker({ stock, selected, onChange, purpose = "extra" }: {
  stock: readonly (IssuedCrateSelection & {name:string})[];
  selected: BareCrateReceiptLine[] | null | undefined;
  onChange(next: BareCrateReceiptLine[] | undefined): void;
  purpose?: "extra" | "carry";
}) {
  const rows = selected ?? [];
  const choices = stock.filter(crate => crate.observedStock > 0 &&
    !rows.some(row => row.crateTypeId === crate.crateTypeId));
  function setQuantity(id: string, quantity: number) {
    const current = stock.find(crate => crate.crateTypeId === id);
    const captured = rows.find(row=>row.crateTypeId===id);
    if (!current || !captured || current.family!==captured.family || current.pocketCount!==captured.pocketCount ||
        !Number.isInteger(quantity) || quantity < 1 ||
        quantity > Math.min(100,current.observedStock,captured.observedAvailable)) return;
    const next = rows.map(row => row.crateTypeId === id ? { ...row, quantity } : row);
    onChange(next);
  }
  return <section id="sale-bare-crates" tabIndex={-1} aria-labelledby="sale-bare-crates-label"
    className="space-y-3 rounded-xl border border-stone-200 p-3">
    <h3 id="sale-bare-crates-label" className="font-semibold">{purpose === "carry" ? "Crates taken with loose drinks" : "Extra empty crates going out"}</h3>
    <p className="text-sm text-stone-600">{purpose === "carry" ? "Did the customer take one of your crates? Choose the actual crate. Leave it blank if they brought their own or took no crate." : "Only add bare crates handed over separately. Don’t add crates already holding drinks in this sale."}</p>
    {selected===null
      ? <div role="alert" className="space-y-2 text-sm text-amber-950">
        <p>The saved extra crates couldn’t be verified. Start the list again before saving.</p>
        <button type="button" className="secondary min-h-11 w-full" onClick={()=>onChange(undefined)}>Start the extra crate list again</button>
      </div>
      : <>
        {!!rows.length && <ul className="space-y-2">
          {rows.map(row => {
            const current = stock.find(crate => crate.crateTypeId === row.crateTypeId);
            const name = current?.name ?? `${row.family}, ${row.pocketCount} pockets`;
            const sameIdentity = current?.family === row.family && current.pocketCount === row.pocketCount;
            const unchanged = sameIdentity && current.observedStock === row.observedAvailable;
            return <li key={row.crateTypeId} className="space-y-1 rounded-lg border border-stone-200 p-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">{name} <span className="text-sm text-stone-600">· {row.pocketCount} pockets</span></p>
                <button type="button" className="secondary min-h-11 px-3 text-sm" aria-label={`Remove ${name}`} onClick={()=>{
                  const next=rows.filter(item=>item.crateTypeId!==row.crateTypeId);
                  onChange(next.length?next:undefined);
                }}>Remove</button>
              </div>
              <label className="block text-sm" htmlFor={`bare-crates-${row.crateTypeId}`}>Quantity · {name}</label>
              <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-2">
                <button type="button" className="secondary min-h-11 min-w-11" aria-label={`One fewer ${name}`}
                  disabled={!sameIdentity || current.observedStock<1 || row.quantity<=1}
                  onClick={()=>setQuantity(row.crateTypeId,Math.min(row.quantity-1,current?.observedStock ?? 0))}>−</button>
                <input id={`bare-crates-${row.crateTypeId}`} type="number" inputMode="numeric" min={1}
                  max={Math.min(100,current?.observedStock ?? row.quantity,row.observedAvailable)} className="min-h-11 w-full"
                  value={row.quantity} disabled={!sameIdentity || current.observedStock<1}
                  onFocus={event=>event.currentTarget.select()}
                  onChange={event=>setQuantity(row.crateTypeId,event.target.valueAsNumber)} />
                <button type="button" className="secondary min-h-11 min-w-11" aria-label={`One more ${name}`}
                  disabled={!sameIdentity || row.quantity>=Math.min(100,current.observedStock,row.observedAvailable)}
                  onClick={()=>setQuantity(row.crateTypeId,row.quantity+1)}>+</button>
              </div>
              {!unchanged && <div role="alert" className="text-sm text-amber-950">
                <p>{sameIdentity ? `Stock changed to ${current.observedStock}. Review the count before saving.` : "This crate type is no longer available. Remove it before saving."}</p>
                {sameIdentity && row.quantity<=current.observedStock && <button type="button" className="secondary mt-1 min-h-11 w-full" onClick={()=>
                  onChange(rows.map(item=>item.crateTypeId===row.crateTypeId?{...item,observedAvailable:current.observedStock}:item))
                }>Confirm current stock for {name}</button>}
              </div>}
            </li>;
          })}
        </ul>}
        <label htmlFor="add-bare-crate" className="block text-sm font-medium">Add a crate type</label>
        <select id="add-bare-crate" className="min-h-11 w-full" value="" disabled={!choices.length || rows.length>=30}
          onChange={event=>{
            const crate=choices.find(item=>item.crateTypeId===event.target.value);
            if (!crate) return;
            onChange([...rows,{crateTypeId:crate.crateTypeId,pocketCount:crate.pocketCount,family:crate.family,
              quantity:1,observedAvailable:crate.observedStock}]);
          }}>
          <option value="">Choose an empty crate</option>
          {choices.map(crate=><option key={crate.crateTypeId} value={crate.crateTypeId}>{crate.name} · {crate.pocketCount} pockets · {crate.observedStock} available</option>)}
        </select>
      </>}
  </section>;
}
