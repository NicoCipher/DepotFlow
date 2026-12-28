"use client";

import { useActionState } from "react";
import { recordCustomerChangeStatus } from "./change-status-action";

export function ChangeStatusForm({businessId,customerId,saleId,requestId,kind,label,confirmation}: {
  businessId:string;customerId:string;saleId:string;requestId:string;kind:"opened"|"paid";
  label:string;confirmation:string;
}) {
  const [state,action,pending] = useActionState(recordCustomerChangeStatus,{message:""});
  return <form action={action} className="space-y-1">
    <input type="hidden" name="businessId" value={businessId}/>
    <input type="hidden" name="customerId" value={customerId}/>
    <input type="hidden" name="saleId" value={saleId}/>
    <input type="hidden" name="requestId" value={requestId}/>
    <input type="hidden" name="kind" value={kind}/>
    <label className="flex min-h-11 items-center gap-2">
      <input type="checkbox" name="confirmed" required disabled={pending}/>{confirmation}
    </label>
    <button className="secondary min-h-11" disabled={pending}>{pending ? "Saving…" : label}</button>
    {state.message && <p role="status">{state.message}</p>}
  </form>;
}
