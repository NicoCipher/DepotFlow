import { DepotFlowMark } from "@/components/depotflow-mark";
import Link from "next/link";
import type { ReactNode } from "react";
import { PausedSalesLink } from "@/components/paused-sales-link";
import { formatNaira } from "@/domain/products";

export type HomeSnapshot = {
  sales_count: number;
  sales_value: number;
  received: number;
  outstanding: number;
  customers_owing: number;
  low_stock: number;
  missing_counts: number;
};

type IconName =
  | "arrow" | "cart" | "wallet" | "sales" | "receive" | "payment"
  | "count" | "empties" | "clock" | "warning" | "people" | "activity"
  | "check" | "box" | "settings";

function HomeIcon({ name, size = 22 }: { name: IconName; size?: number }) {
  const shapes: Record<IconName, ReactNode> = {
    arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
    cart: <><circle cx="9" cy="20" r="1" /><circle cx="19" cy="20" r="1" /><path d="M2 3h2l2.5 12.5a2 2 0 0 0 2 1.5h10a2 2 0 0 0 2-1.5L22 7H5" /></>,
    wallet: <><rect x="3" y="5" width="18" height="15" rx="3" /><path d="M3 9h18m-5 5h2" /></>,
    sales: <><rect x="5" y="2.5" width="14" height="19" rx="2" /><path d="M8 7h8M8 11h8m-8 4h5" /></>,
    receive: <><path d="m3 8 9-5 9 5v10l-9 5-9-5V8Z" /><path d="m3 8 9 5 9-5M12 13v10m0-20v7" /></>,
    payment: <><rect x="2.5" y="5" width="19" height="14" rx="3" /><path d="M2.5 10h19m-14 5h4" /></>,
    count: <><path d="M8 4h-3a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3" /><rect x="8" y="2" width="8" height="4" rx="1" /><path d="m8 13 2 2 4-4m2 3h2M8 19h10" /></>,
    empties: <><path d="M9 3h6l2 4v13a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V7l2-4Z" /><path d="M7 10h10M9 3v4h6" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    warning: <><path d="m12 3 10 18H2L12 3Z" /><path d="M12 9v5m0 3h.01" /></>,
    people: <><circle cx="9" cy="8" r="3" /><path d="M3 20v-2a6 6 0 0 1 12 0v2M17 6a3 3 0 0 1 0 6M18 15a5 5 0 0 1 3 5" /></>,
    activity: <><path d="M3 12h4l3-7 4 14 3-7h4" /></>,
    check: <><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></>,
    box: <><path d="m3 7 9-4 9 4v10l-9 4-9-4V7Z" /><path d="m3 7 9 4 9-4M12 11v10" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9 7 7m10 10 2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1" /></>,
  };
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.75"
      strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      {shapes[name]}
    </svg>
  );
}

const homeActions = [
  { id: "receive", icon: "receive", title: "Receive stock", description: "Add a delivery", colour: "bg-emerald-50 text-emerald-800" },
  { id: "payment", icon: "payment", title: "Record payment", description: "Choose a customer", colour: "bg-blue-50 text-blue-800" },
  { id: "count", icon: "count", title: "Count stock", description: "Check what is here", colour: "bg-amber-50 text-amber-800" },
  { id: "empties", icon: "empties", title: "Customer empties", description: "Crates & bottles owed", colour: "bg-violet-50 text-violet-800" },
] as const;
type HomeAction = (typeof homeActions)[number];
type ActionTarget = { href: string; note?: string } | { reason: string };
type HomeTargets = Record<HomeAction["id"], ActionTarget>;
const originalTargets: HomeTargets = {
  receive: { href: "/stock/receive" }, payment: { href: "/customers" },
  count: { href: "/stock/count" }, empties: { href: "/empties" },
};
const homeLinks = ["Customers", "Stock", "Records", "Deposit prices"] as const;
type HomeLinks = Record<(typeof homeLinks)[number], string>;

function QuickAction({ action, target }: { action: HomeAction; target: ActionTarget }) {
  const available = "href" in target;
  const className = "group flex min-h-28 min-w-0 flex-col justify-between rounded-2xl border p-4 text-left no-underline sm:min-h-40 sm:p-5";
  const content = <>
    <span className={`inline-grid size-11 place-items-center rounded-xl ${available ? action.colour : "bg-stone-200 text-stone-600"}`}>
      <HomeIcon name={action.icon} size={23}/>
    </span>
    <span className="mt-3 flex min-w-0 items-end justify-between gap-1 sm:mt-4">
      <span className="min-w-0">
        <strong className={`block text-[15px] font-bold leading-5 sm:text-base ${available ? "text-stone-950" : "text-stone-700"}`}>{action.title}</strong>
        <span className="mt-1 block text-xs leading-4 text-stone-600 sm:text-sm">{available ? target.note ?? action.description : target.reason}</span>
      </span>
      {available && <span className="shrink-0 text-emerald-800 motion-safe:transition-transform motion-safe:group-hover:translate-x-1"><HomeIcon name="arrow" size={18}/></span>}
    </span>
  </>;
  return available
    ? <Link href={target.href} className={`${className} border-stone-200/90 bg-white shadow-[0_2px_8px_rgba(22,40,30,0.025)] hover:border-emerald-300 hover:shadow-md focus-visible:outline-emerald-700`}>{content}</Link>
    : <button type="button" disabled className={`${className} cursor-not-allowed border-stone-200 bg-stone-100`}>{content}</button>;
}

function AttentionRow({
  href, icon, title, description, value, warm = false,
}: {
  href: string; icon: IconName; title: string; description: string; value: string; warm?: boolean;
}) {
  return (
    <Link href={href} className={`group flex min-h-20 min-w-0 items-center gap-3 px-4 py-3 transition-colors hover:bg-stone-50 focus-visible:relative focus-visible:z-10 sm:px-5 ${warm ? "bg-amber-50/65 hover:bg-amber-50" : "bg-white"}`}>
      <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${warm ? "bg-amber-100 text-amber-800" : "bg-stone-100 text-stone-700"}`}>
        <HomeIcon name={icon} size={20}/>
      </span>
      <span className="min-w-0 flex-1">
        <strong className="block text-sm font-bold leading-5 text-stone-900 sm:text-[15px]">{title}</strong>
        <span className="mt-0.5 block text-xs leading-4 text-stone-600 sm:text-[13px]">{description}</span>
      </span>
      <span className="flex min-w-0 max-w-[45%] shrink-0 items-center gap-2">
        <strong className="min-w-0 break-words text-right text-sm font-bold leading-5 text-emerald-900 sm:text-base">{value}</strong>
        <span className="shrink-0 text-stone-500 group-hover:text-emerald-800"><HomeIcon name="arrow" size={17}/></span>
      </span>
    </Link>
  );
}

function SaleHero({ href, scoped = false }: { href: string | null; scoped?: boolean }) {
  const frame = "group relative isolate flex min-h-[164px] flex-1 flex-col justify-between overflow-hidden rounded-[1.5rem] p-5 text-left sm:min-h-[310px] sm:p-7 md:min-h-[340px] xl:p-8";
  const content = <>
            <span aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 -z-10 size-72 rounded-full border-[46px] border-white/[0.045] sm:size-96" />
            <span aria-hidden="true" className="pointer-events-none absolute -bottom-44 right-2 -z-10 size-80 rounded-full bg-emerald-300/[0.075] blur-2xl" />
            <span className="relative">
              <span className="hidden items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.13em] sm:inline-flex">
                <HomeIcon name="cart" size={16}/> Daily work
              </span>
              <span className="block max-w-[24ch] text-2xl font-extrabold leading-[1.1] tracking-[-0.035em] sm:mt-5 sm:text-[clamp(1.95rem,4.2vw,3.1rem)]">
                {href ? "Ready for your next sale?" : "Sales aren’t available yet"}
              </span>
              <span className={`mt-2 block max-w-md text-sm leading-5 sm:mt-3 sm:text-base sm:leading-6 ${href ? "text-emerald-100/90" : "text-stone-600"}`}>
                {href ? "Add drinks and take payment. Walk-ins welcome." : "You can still view this depot’s records, customers and stock."}
              </span>
            </span>
            <span className="relative mt-4 flex flex-wrap items-center justify-between gap-4 sm:mt-7">
              <span className="inline-flex min-h-12 items-center gap-3 rounded-xl bg-white px-5 py-3 text-sm font-extrabold text-emerald-950 transition-colors group-hover:bg-emerald-50 sm:text-base">
                Record a sale <HomeIcon name="arrow" size={19}/>
              </span>
              <span className="hidden text-right text-xs font-medium sm:block">Customer → Drinks → Payment</span>
            </span>

  </>;
  return href
    ? <Link href={href} aria-label={scoped ? "Record a sale" : undefined}
        className={`${frame} bg-[#084b39] text-white no-underline shadow-[0_12px_28px_rgba(5,54,40,0.14)] hover:shadow-[0_16px_34px_rgba(5,54,40,0.2)]`}>{content}</Link>
    : <button type="button" disabled className={`${frame} cursor-not-allowed border border-stone-200 bg-stone-100 text-stone-700`}>{content}</button>;
}

type TodaySales = { paid: number; value: number; count: number };

function MoneyHighlights({ recordsHref, snapshot, recordsLabel = "View sales", title = "Today’s money",
  paidLabel = "Money received", paidDescription = "Payments collected today, including old debts",
}: {
  recordsHref: string; snapshot: TodaySales | null; recordsLabel?: string; title?: string;
  paidLabel?: string; paidDescription?: string;
}) {
  return (
    <section aria-labelledby="money-heading" className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 lg:mb-4">
            <h2 id="money-heading" className="text-lg font-extrabold tracking-tight text-stone-950">{title}</h2>
            <Link href={recordsHref} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-bold text-emerald-800 hover:bg-emerald-50">
              {recordsLabel} <HomeIcon name="arrow" size={17}/>
            </Link>
          </div>
          {snapshot === null ? <p role="status" className="rounded-2xl border border-stone-200 bg-white p-5 text-sm text-stone-700">Couldn’t load today’s totals. You can still open Records.</p> : <div className="grid min-w-0 gap-3 sm:grid-cols-2 md:grid-cols-1">
            <div className="flex min-w-0 flex-col justify-between rounded-2xl border border-emerald-200 bg-[#E7F3E9] p-5 sm:p-6">
              <span className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold text-emerald-950">{paidLabel}</span>
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/65 text-emerald-800"><HomeIcon name="wallet" size={21}/></span>
              </span>
              <span className="mt-3 block min-w-0 break-words text-[clamp(1.65rem,3.15vw,2.45rem)] font-extrabold leading-tight tracking-[-0.045em] text-[#0C4B37] [overflow-wrap:anywhere]">{formatNaira(snapshot.paid)}</span>
              <span className="mt-2 text-xs leading-5 text-emerald-900/90 sm:text-sm">{paidDescription}</span>
            </div>
            <div className="flex min-w-0 flex-col justify-between rounded-2xl border border-stone-200 bg-white p-5 shadow-[0_2px_8px_rgba(22,40,30,0.025)] sm:p-6">
              <span className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold text-stone-800">Sales value</span>
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#F6F2E9] text-stone-700"><HomeIcon name="sales" size={21}/></span>
              </span>
              <span className="mt-3 block min-w-0 break-words text-[clamp(1.65rem,3.15vw,2.45rem)] font-extrabold leading-tight tracking-[-0.045em] text-stone-950 [overflow-wrap:anywhere]">{formatNaira(snapshot.value)}</span>
              <span className="mt-2 text-xs leading-5 text-stone-600 sm:text-sm">
                {snapshot.count} {snapshot.count === 1 ? "sale" : "sales"} recorded today · Includes unpaid sales
              </span>
            </div>
          </div>}
        </section>
  );
}

const activityLinkStyle = "inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 py-2 text-sm font-bold no-underline";

function HomeActivityShortcut({ href }: { href?: string }) {
  const content = <><HomeIcon name="activity" size={18}/> View activity</>;
  return href
    ? <Link href={href} className={`${activityLinkStyle} border-stone-200 bg-white text-emerald-900 hover:border-emerald-300 hover:bg-emerald-50`}>{content}</Link>
    : <button type="button" disabled title="Activity summary isn’t available for this depot yet."
        className={`${activityLinkStyle} cursor-not-allowed border-stone-200 bg-stone-100 text-stone-500`}>{content}</button>;
}

/** Both active-home routes render this layout; their data and actions are supplied by their own route. */
function ShopHomeLayout({ dayLabel, shopName, headerAction, sale, money,
  targets, navigation, attention, footer,
}: {
  dayLabel: string; shopName?: string; headerAction?: ReactNode;
  sale: ReactNode; money: Parameters<typeof MoneyHighlights>[0]; targets: HomeTargets; navigation: HomeLinks;
  attention?: ReactNode; footer?: ReactNode;
}) {
  return (
    <div data-shop-home className="mx-auto min-w-0 max-w-6xl space-y-7 pb-8 sm:space-y-8 lg:space-y-10">
      <header className="flex flex-wrap items-end justify-between gap-3 pb-1">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-3">
            <DepotFlowMark/>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[0.13em] text-emerald-800">DepotFlow</p>
              <p className="mt-0.5 break-words text-sm font-bold text-stone-900">{shopName ?? "Your shop"}</p>
            </div>
          </div>
          <h1 className="mt-4 break-words text-[clamp(1.9rem,4vw,2.75rem)] font-extrabold tracking-[-0.035em] text-stone-950">Your shop today</h1>
          <p className="mt-1 text-sm leading-6 text-stone-600">{dayLabel}</p>
        </div>
        {headerAction}
      </header>
      <div className="grid min-w-0 gap-5 md:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)] md:items-start md:gap-5">
        <section aria-label="Start a sale" className="flex min-w-0 flex-col gap-3 md:col-start-1 md:row-start-1">{sale}</section>
        <section aria-labelledby="quick-heading" className="min-w-0 md:col-start-1 md:row-start-2">
          <div className="mb-4">
            <h2 id="quick-heading" className="text-lg font-extrabold tracking-tight text-stone-950 sm:text-xl">Quick actions</h2>
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-2 xl:grid-cols-4">
            {homeActions.map(action => <QuickAction key={action.id} action={action} target={targets[action.id]}/>)}
          </div>
        </section>
        <div className="min-w-0 md:col-start-2 md:row-start-1"><MoneyHighlights {...money}/></div>
        <div className="min-w-0 md:col-start-2 md:row-start-2">
          {attention ?? <section aria-labelledby="attention-heading">
          <h2 id="attention-heading" className="mb-4 text-lg font-extrabold tracking-tight sm:text-xl">Things to check</h2>
          <p className="rounded-2xl border border-stone-200 bg-stone-100 p-5 text-sm text-stone-600">
            This depot’s summary isn’t available yet. Open Stock or Customers to check the details.
          </p>
        </section>}
        </div>
      </div>
      <nav aria-label="Shop pages" className="flex flex-wrap gap-2">
        {homeLinks.map(label => <Link key={label} href={navigation[label]} className="depot-flow-control no-underline">{label}</Link>)}
      </nav>
      {footer}
    </div>
  );
}

export function DepotDashboard({ businessId, businessName, dayLabel, canSell, canSwitch, today, canReceive, canPay, canReturn }: {
  businessId: string; businessName: string; dayLabel: string; canSell: boolean; canSwitch: boolean; today: TodaySales | null;
  canReceive: boolean; canPay: boolean; canReturn: boolean;
}) {
  const base = `/businesses/${businessId}`;
  const targets: HomeTargets = {
    receive: canReceive ? { href: `${base}/stock#receive-stock`, note: "Choose a drink to receive" } : { reason: "Receiving isn’t available for this depot yet." },
    payment: canPay ? { href: `${base}/customers?task=payment` } : { reason: "Payments aren’t available for this depot yet." },
    count: { reason: "Active stock counts aren’t available for this depot yet." },
    empties: canReturn ? { href: `${base}/customers?task=returns`, note: "Find returns from deposit sales" } : { reason: "Customer returns aren’t available for this depot yet." },
  };
  return <ShopHomeLayout dayLabel={dayLabel} shopName={businessName}
    headerAction={<div className="flex flex-wrap gap-2"><HomeActivityShortcut/>
      {canSwitch && <Link href="/businesses" className="depot-flow-control">Switch depot <HomeIcon name="arrow" size={17}/></Link>}
    </div>}
    sale={<SaleHero href={canSell ? `${base}/sales` : null} scoped/>}
    money={{ recordsHref: `${base}/records?range=today`, recordsLabel: "View today’s sales",
      title: "Today’s sales", paidLabel: "Paid on today’s sales",
      paidDescription: "Drink payments only. Excludes deposits and old debt.", snapshot: today }}
    targets={targets} navigation={{ Customers: `${base}/customers`, Stock: `${base}/stock`,
      Records: `${base}/records`, "Deposit prices": `${base}/deposit-prices` }}/>;
}

export function HomeDashboard({
  ownerId, dayLabel, snapshot, emptiesCustomers, heldCrates, heldBottles, drinksNeedingSetup,
}: {
  ownerId: string;
  dayLabel: string;
  snapshot: HomeSnapshot;
  emptiesCustomers: number;
  heldCrates: number;
  heldBottles: number;
  drinksNeedingSetup: number;
}) {
  const hasHeldEmpties = heldCrates > 0 || heldBottles > 0;
  const lowStockOnly = Math.max(0, snapshot.low_stock - snapshot.missing_counts);
  const attentionCount =
    Number(snapshot.customers_owing > 0) +
    Number(emptiesCustomers > 0) +
    Number(hasHeldEmpties) +
    Number(lowStockOnly > 0) +
    Number(snapshot.missing_counts > 0) +
    Number(drinksNeedingSetup > 0);

  return <ShopHomeLayout dayLabel={dayLabel}
    headerAction={<HomeActivityShortcut href="/activity"/>}
    sale={<><SaleHero href="/record-sale"/><PausedSalesLink ownerId={ownerId} prominent/></>}
    money={{ recordsHref: "/sales", snapshot: { paid: snapshot.received, value: snapshot.sales_value, count: snapshot.sales_count } }}
    targets={originalTargets} navigation={{ Customers: "/customers", Stock: "/stock", Records: "/sales", "Deposit prices": "/empties-rules" }}
    attention={
        <section aria-labelledby="attention-heading" className="min-w-0">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="attention-heading" className="text-lg font-extrabold tracking-tight text-stone-950 sm:text-xl">Things to check</h2>
              <p className="mt-1 text-sm text-stone-600">Follow up whenever you are ready.</p>
            </div>
            {attentionCount > 0 && (
              <span className="rounded-full bg-amber-100 px-3 py-1.5 text-xs font-extrabold text-amber-900">
                {attentionCount} {attentionCount === 1 ? "item" : "items"}
              </span>
            )}
          </div>
          {attentionCount === 0 ? (
            <div className="flex min-h-48 items-center gap-4 rounded-2xl border border-emerald-100 bg-emerald-50 p-5">
              <span className="grid size-12 shrink-0 place-items-center rounded-full bg-white text-emerald-800"><HomeIcon name="check" size={24}/></span>
              <span>
                <strong className="block text-base font-bold text-emerald-950">All caught up</strong>
                <span className="mt-1 block text-sm leading-6 text-emerald-900">Stock, customer balances and setup items will appear here when they need attention.</span>
              </span>
            </div>
          ) : (
            <div className="min-w-0 divide-y divide-stone-100 overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-[0_2px_8px_rgba(22,40,30,0.025)]">
              {snapshot.customers_owing > 0 && (
                <AttentionRow href="/customers" icon="people" title="Money customers owe"
                  description={`${snapshot.customers_owing} ${snapshot.customers_owing === 1 ? "customer owes" : "customers owe"} money`}
                  value={formatNaira(snapshot.outstanding)}/>
              )}
              {emptiesCustomers > 0 && (
                <AttentionRow href="/empties" icon="empties" title="Empties customers owe"
                  description="Crates and bottles still outstanding"
                  value={`${emptiesCustomers} ${emptiesCustomers === 1 ? "customer" : "customers"}`}/>
              )}
              {hasHeldEmpties && (
                <AttentionRow href="/empties" icon="warning" warm title="Different empties held"
                  description="Customers may still owe the correct types"
                  value={[heldCrates > 0 ? `${heldCrates} ${heldCrates === 1 ? "crate" : "crates"}` : "", heldBottles > 0 ? `${heldBottles} ${heldBottles === 1 ? "bottle" : "bottles"}` : ""].filter(Boolean).join(" · ")}/>
              )}
              {lowStockOnly > 0 && (
                <AttentionRow href="/stock" icon="box" title="Low stock" description="One crate or less remaining"
                  value={`${lowStockOnly} ${lowStockOnly === 1 ? "drink" : "drinks"}`}/>
              )}
              {snapshot.missing_counts > 0 && (
                <AttentionRow href="/stock/count" icon="count" title="Stock not counted"
                  description="Set what is physically in the depot" value={String(snapshot.missing_counts)}/>
              )}
              {drinksNeedingSetup > 0 && (
                <AttentionRow href="/products" icon="settings" title="Drinks need setup"
                  description="Add missing crate details before selling" value={String(drinksNeedingSetup)}/>
              )}
            </div>
          )}
        </section>
    }
    footer={
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-5 text-sm text-stone-600">
        <p>Every sale, payment and stock change stays in your records.</p>
        <Link href="/activity" className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 font-bold text-emerald-900 hover:bg-emerald-50">
          View store activity <HomeIcon name="arrow" size={17}/>
        </Link>
      </footer>
    }/>;
}
