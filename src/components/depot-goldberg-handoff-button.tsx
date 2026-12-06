"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { stageGoldbergOpening } from "@/app/businesses/[businessId]/opening/actions";

export function DepotGoldbergHandoffButton({ businessId, token }: { businessId:string; token:string }) {
  const [state, action, pending] = useActionState(stageGoldbergOpening,{posted:false,message:""});
  const router=useRouter();
  useEffect(()=>{if (state.posted) router.refresh();},[state.posted,router]);
  return <section className="rounded-2xl border border-[var(--rule)] p-4">
    <h2 className="font-bold">Stage Goldberg in Stock</h2>
    <p className="mt-1 text-sm text-[var(--review-muted)]">
      This posts only Goldberg’s saved drink count and selling prices. The other drinks and empty returns stay saved for review. Sales stay off.
    </p>
    <form action={action} className="mt-3 space-y-3" aria-busy={pending}>
      <input type="hidden" name="business_id" value={businessId}/>
      <input type="hidden" name="review_token" value={token}/>
      {!state.posted && <button className="primary min-h-12 w-full" disabled={pending} type="submit">
        {pending ? "Setting up Goldberg…" : "Stage Goldberg in Stock"}
      </button>}
      {state.message && <p role={state.posted ? "status" : "alert"} className="rounded-lg border border-[var(--rule)] p-3 text-sm">{state.message}</p>}
    </form>
  </section>;
}
