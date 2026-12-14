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
    {mode ? <div className="flex min-h-11 items-center justify-between gap-3 border-b border-[var(--rule)] pb-2">
      <span className="depot-identity-icon inline-flex min-h-9 items-center rounded-full px-3 text-sm font-semibold">{modes.find(item=>item.id===mode)?.title}</span>
      <Link href={path} aria-label="Change return type" className="depot-flow-control min-h-11 px-2 text-sm">Change</Link>
    </div> : <section aria-labelledby="choose-return-type">
      <h2 id="choose-return-type" className="mb-2 text-sm font-bold">What’s this return for?</h2>
      <ul className="divide-y divide-[var(--rule)] border-y border-[var(--rule)]">
        {modes.map(item=><li key={item.id}><Link href={`${path}?mode=${item.id}`}
          className="flex min-h-14 items-center gap-3 px-1 py-2 text-sm font-semibold text-[var(--foreground)] no-underline hover:bg-[var(--surface-soft)]">
          <span className="flex-1">{item.title}</span>
          <CustomerIcon name="chevron" className="size-4 shrink-0 text-[var(--review-muted)]"/>
        </Link></li>)}
      </ul>
    </section>}
    {children}
  </main>;
}
