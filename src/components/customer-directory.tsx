import Link from "next/link";
import type { ReactNode } from "react";
import { CustomerDirectorySearch } from "@/components/customer-directory-search";
import { CustomerDirectoryCards } from "@/components/customer-account-ui";
import { CustomerIcon } from "@/components/customer-icon";
import { PageIntro } from "@/components/page-intro";

export function CustomerDirectory({
  path, query, total, page, hasNext, previousHref, nextHref, addHref, task, description,
  notices, children,
}: {
  path: string; query: string; total: number; page: number; hasNext: boolean;
  previousHref: string; nextHref: string; addHref: string;
  task?: "payment" | "returns" | null; description?: string;
  notices?: ReactNode; children: ReactNode;
}) {
  const clearPath = task ? `${path}?${new URLSearchParams({task})}` : path;
  return <section aria-label="Customer list" data-customer-directory>
    <PageIntro eyebrow="Customer accounts" title="Customers"
      description={description ?? "Find someone, see what they owe and choose what to do next."}
      action={<Link href={addHref} className="primary inline-flex w-full items-center justify-center gap-2 sm:w-auto">
        <CustomerIcon name="person-add" className="size-5 shrink-0"/> Add customer
      </Link>}/>
    {notices}
    <div className="mb-4 sm:mb-6"><CustomerDirectorySearch path={path} query={query} clearPath={clearPath} task={task}/></div>
    <div className="mb-2.5 flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="text-lg font-semibold text-stone-950">{query ? "Search results" : "Your customers"}</h2>
        <p className="text-sm text-stone-600">
          {total} {query ? "matching" : "active"} {total === 1 ? "customer" : "customers"}
        </p>
      </div>
      <span className="text-xs font-medium text-stone-500">Sorted by name</span>
    </div>
    {children ? <CustomerDirectoryCards>{children}</CustomerDirectoryCards> :
      <div className="rounded-2xl border border-dashed border-stone-300 bg-white px-5 py-9">
        <h3 className="text-xl font-semibold">{query ? "No customer found" : page > 1 ? "No customers on this page" : "No customers yet"}</h3>
        <p className="mt-2 text-stone-600">
          {query ? "Try another spelling or phone number." : page > 1 ? "Go back a page to see more customers." : "Add a customer to track their money and empties in one place."}
        </p>
        {!query && page === 1 && <Link href={addHref} className="primary mt-5 inline-flex min-h-11 items-center gap-2"><CustomerIcon name="person-add" className="size-4 shrink-0"/> Add your first customer</Link>}
      </div>}
    {(page>1||hasNext) && <nav aria-label="Customer pages" className="mt-6 flex flex-wrap justify-between gap-3">
      {page>1 ? <Link href={previousHref} className="secondary inline-flex min-h-11 items-center gap-2"><CustomerIcon name="chevron" className="size-4 rotate-180"/> Previous</Link> : <span/>}
      {hasNext && <Link href={nextHref} className="secondary inline-flex min-h-11 items-center gap-2">Next <CustomerIcon name="chevron" className="size-4"/></Link>}
    </nav>}
  </section>;
}
