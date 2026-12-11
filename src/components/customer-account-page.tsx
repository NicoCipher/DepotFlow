import Link from "next/link";
import type { ReactNode } from "react";
import { CustomerIcon } from "@/components/customer-icon";
import { CustomerAccountHeader } from "@/components/customer-account-ui";

export function CustomerAccountPage({ customer, listHref, manageHref, summary, actions, history, details, notice }: {
  customer: { name: string; phone?: string | null; subtitle?: string | null; archived?: boolean; address?: string | null };
  listHref: string;
  manageHref: string;
  summary: ReactNode;
  actions?: ReactNode;
  history: ReactNode;
  details?: ReactNode;
  notice?: ReactNode;
}) {
  return <section className="mx-auto w-full max-w-5xl space-y-4 pb-8">
    <Link className="depot-flow-control min-h-11 gap-1 text-sm" href={listHref}>
      <CustomerIcon name="chevron" className="size-4 rotate-180"/> Customers
    </Link>
    <CustomerAccountHeader {...customer} manageHref={manageHref}/>
    {notice}
    {summary}
    {customer.archived ? <p className="rounded-xl bg-stone-100 p-3 text-sm text-stone-700">
      Archived. History stays available. Restore this customer in Manage before recording new activity.
    </p> : actions}
    <div className={details ? "grid items-start gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]" : "space-y-4"}>
      <div className="min-w-0">{history}</div>
      {details && <div className="min-w-0 space-y-4">{details}</div>}
    </div>
    {customer.address && <details className="rounded-xl border border-[var(--rule)] px-3">
      <summary className="cursor-pointer py-3 text-sm font-semibold">Address</summary>
      <p className="whitespace-pre-line break-words pb-3 text-sm text-[var(--review-muted)]">{customer.address}</p>
    </details>}
  </section>;
}

export function ManageCustomerPage({ accountHref, children }: { accountHref: string; children: ReactNode }) {
  return <section className="mx-auto w-full max-w-xl space-y-3 pb-8">
    <Link className="depot-flow-control min-h-11 gap-1 text-sm" href={accountHref}>
      <CustomerIcon name="chevron" className="size-4 rotate-180"/> Customer account
    </Link>
    <h1>Manage Customer</h1>
    {children}
  </section>;
}


export function CustomerEmptiesTerms({ depositRequired, canOwe, requireDeposit }: {
  depositRequired: boolean;
  canOwe: () => Promise<void>;
  requireDeposit: () => Promise<void>;
}) {
  return <section className="space-y-2 border-t border-[var(--rule)] pt-4">
    <h2 className="flex items-center gap-2 text-base font-semibold">
      <CustomerIcon name="crate" className="size-4"/> If empties are missing
    </h2>
    <div className="grid grid-cols-2 gap-2">
      <form action={canOwe}>
        <button aria-pressed={!depositRequired} className={depositRequired ? "secondary w-full" : "primary w-full"}>
          Can owe empties
        </button>
      </form>
      <form action={requireDeposit}>
        <button aria-pressed={depositRequired} className={depositRequired ? "primary w-full" : "secondary w-full"}>
          Deposit required
        </button>
      </form>
    </div>
  </section>;
}
