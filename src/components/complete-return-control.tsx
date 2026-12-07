"use client";

import {useId, useState} from "react";
import {SaleIcon} from "@/components/sale-icon";
import type {ObservedCompleteReturn, ReviewedReturnOption} from "@/domain/complete-return-checkout-bridge";

export type CompleteReturnChoice = ReviewedReturnOption & {
  offeredLabel:string;
  owedLabel:string;
};

const choiceKey = (option:Pick<ReviewedReturnOption,"version"|"owedProductId"|"offeredCatalogueId"|"crateTypeId">) =>
  [option.version,option.owedProductId,option.offeredCatalogueId,option.crateTypeId].join(":");

/** A choice comes from the scoped checkout review, never from a typed
 * crate name. This deliberately handles one whole, single-drink return.
 * Anything incomplete or mixed stays in the ordinary count/hold flow. */
export function CompleteReturnControl({choices,confirmed,onConfirm,onRemove}:{
  choices:readonly CompleteReturnChoice[];
  confirmed:ObservedCompleteReturn|null;
  onConfirm:(observed:ObservedCompleteReturn)=>void;
  onRemove:()=>void;
}) {
  const label=useId(),select=useId(),detail=useId();
  const [pending,setPending]=useState("");
  const [checked,setChecked]=useState(false);
  const eligible=choices.filter(option=>
    Number.isSafeInteger(option.incomingPockets)&&option.incomingPockets>0&&option.incomingPockets<=120&&
    option.compatibleBottleIds.includes(option.offeredCatalogueId));
  const selected=eligible.find(option=>choiceKey(option)===pending);
  const applied=confirmed?eligible.find(option=>choiceKey(option)===choiceKey(confirmed)):undefined;
  if(!eligible.length&&!confirmed) return null;
  return (
    <section aria-labelledby={label} className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4">
      <h3 id={label} className="flex items-center gap-2 text-sm font-extrabold text-stone-950">
        <SaleIcon name="check" className="size-4 text-emerald-800" aria-hidden="true" /> Complete crate swap
      </h3>
      {confirmed ? <>
        {applied ? <p role="status" className="text-sm text-emerald-950">
          <strong>Swap added.</strong> Received {applied.incomingPockets} {applied.offeredLabel} empties.
          {" "}Settles the {applied.owedLabel} crate only.
        </p> : <p role="alert" className="text-sm text-amber-950">
          This swap is no longer available. Remove it and check the empties again.
        </p>}
        <button type="button" className="secondary min-h-11" onClick={()=>{
          setChecked(false);setPending("");onRemove();
        }}>Remove swap</button>
      </> : <>
        <p className="text-sm text-stone-700">Use this only for a crate filled with matching empty bottles. Count any other empties separately.</p>
        <label htmlFor={select} className="block text-sm font-semibold">Which crate came back?</label>
        <select id={select} value={pending} onChange={e=>{setPending(e.target.value);setChecked(false);}}
          className="min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 text-sm">
          <option value="">Choose a crate</option>
          {eligible.map(option=><option key={choiceKey(option)} value={choiceKey(option)}>
            {option.offeredLabel} ({option.incomingPockets} bottles) for {option.owedLabel}
          </option>)}
        </select>
        {selected&&<>
          <p id={detail} className="text-sm text-stone-700">
            Receive {selected.incomingPockets} empty bottles. Settle one {selected.owedLabel} crate and {selected.outgoingPockets} bottles on this sale.
          </p>
          <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
            <input type="checkbox" checked={checked} aria-describedby={detail} onChange={e=>setChecked(e.target.checked)} />
            I checked all {selected.incomingPockets} bottles are {selected.offeredLabel}.
          </label>
          <button type="button" disabled={!checked} className="secondary min-h-11" onClick={()=>onConfirm({
            version:selected.version,owedProductId:selected.owedProductId,offeredCatalogueId:selected.offeredCatalogueId,
            crateTypeId:selected.crateTypeId,bottles:Array(selected.incomingPockets).fill(selected.offeredCatalogueId),
          })}>Use this swap</button>
        </>}
      </>}
    </section>
  );
}
