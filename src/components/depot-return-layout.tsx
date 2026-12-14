import Link from "next/link";
import { CustomerIcon } from "@/components/customer-icon";
import type { ReactNode } from "react";

const modes = [
  {id:"debt",title:"Recorded debt"},
  {id:"deposit",title:"Deposit return"},
  {id:"stock",title:"Stock only"},
] as const;
export type ReturnMode = (typeof modes)[number]["id"];
export function readReturnMode(value: unknown): ReturnMode | null {
  return value === "debt" || value === "deposit" || value === "stock" ? value : null;
}

export function DepotReturnLayout({ businessName, customerName, path, pickerHref, mode, children }: {
  businessName:string; customerName:string; path:string; pickerHref:string; mode:ReturnMode|null; children:ReactNode;
}) {
  return <main className="mx-auto w-full max-w-xl space-y-4 px-1 pb-10">
    <header>
      <Link href={pickerHref} className="depot-flow-control -ml-3 w-fit">
        <CustomerIcon name="chevron" className="size-4 rotate-180"/> Choose customer
      </Link>
      <div className="mt-1 flex items-center gap-3">
        <span aria-hidden="true" className="depot-identity-icon grid size-10 shrink-0 place-items-center rounded-xl">
          <CustomerIcon name="empties-return" className="size-5"/>
        </span>
        <div className="min-w-0">
          <p className="break-words text-xs font-semibold text-[var(--review-muted)]">{businessName}</p>
          <h1 className="text-2xl font-extrabold leading-tight tracking-tight">Return empties</h1>
        </div>
      </div>
      <p className="mt-2 text-sm font-semibold">{customerName}</p>
    </header>
    <nav aria-label="Return type" className="flex flex-wrap gap-1 border-b border-[var(--rule)] pb-2">
      {modes.map(item=><Link key={item.id} href={`${path}?mode=${item.id}`} aria-current={mode===item.id?"page":undefined}
        className={`inline-flex min-h-11 items-center rounded-full px-3 text-sm font-semibold ${mode===item.id?"depot-identity-icon":"text-[var(--review-muted)] hover:bg-[var(--surface-soft)]"}`}>{item.title}</Link>)}
    </nav>
    {children}
  </main>;
}
