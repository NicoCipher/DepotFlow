"use client";
import { useActionState } from "react";
import { saveLinkedSettlement } from "./linked-settlement-action";
export type LinkedPreview = {saved:true;receipt:string;bottles:{name:string;quantity:number}[]}
  | {saved:false;receipt:string;bottles:{name:string;quantity:number}[];saleId:string;pickupId:string;pickupDate:string};
export function LinkedSettlementCard({preview,businessId,customerId}:{preview:LinkedPreview;businessId:string;customerId:string}) {
  if (preview.saved) return <p role="status" className="rounded-xl border border-[var(--rule)] px-4 py-3 text-sm">
    Bottles from <strong>{preview.receipt}</strong> settled using the saved pickup.</p>;
  return <LinkedSettlementForm preview={preview} businessId={businessId} customerId={customerId}/>;
}
function LinkedSettlementForm({preview,businessId,customerId}:{preview:Extract<LinkedPreview,{saved:false}>;businessId:string;customerId:string}) {
  const action=saveLinkedSettlement.bind(null,{businessId,customerId,saleId:preview.saleId,pickupId:preview.pickupId,bottles:preview.bottles});
  const [message,submit,pending]=useActionState(action,"");
  const done=message.startsWith("Settlement saved.");
  return <details className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4">
    <summary className="min-h-11 cursor-pointer py-2 font-bold">Settle bottles from an existing pickup</summary>
    <form action={submit} className="space-y-3">
      <p className="text-sm text-[var(--review-muted)]">Sale {preview.receipt} · Pickup {preview.pickupDate}</p>
      <ul className="space-y-1 text-sm">{preview.bottles.map(b=><li key={b.name} className="flex justify-between gap-2"><span>{b.name}</span><strong>{b.quantity}</strong></li>)}</ul>
      <p className="text-sm">This clears these bottles only. It does not add to stock or record another return.</p>
      {!done&&<><label htmlFor="linked-settlement-reason" className="text-sm">Reason for the agreement</label>
        <textarea id="linked-settlement-reason" name="reason" minLength={8} maxLength={240} required disabled={pending}/>
        <button type="submit" className="primary w-full" disabled={pending}>{pending?"Saving…":"Confirm linked settlement"}</button></>}
      {message&&<p role={done?"status":"alert"} className="text-sm font-semibold">{message}</p>}
    </form>
  </details>;
}
