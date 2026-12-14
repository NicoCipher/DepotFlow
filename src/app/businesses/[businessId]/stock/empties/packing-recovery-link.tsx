"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { packingStorageKey, read, saved, serverSnapshot, subscribe } from "./packing-recovery-store";

export function PackingRecoveryLink({actor,businessId}:{actor:string;businessId:string}) {
  const key=packingStorageKey(actor,businessId);
  const pending=saved(useSyncExternalStore(subscribe,()=>read(key),serverSnapshot));
  if (!pending || pending.p_business!==businessId) return null;
  return <Link href={`/businesses/${businessId}/stock/empties/pack/${pending.p_product}`}
    className="depot-flow-control flex min-h-11 w-fit" prefetch={false}>Check packing save</Link>;
}
