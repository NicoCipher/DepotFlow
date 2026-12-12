import { DepotMasthead } from "@/components/depot-masthead";
import Link from "next/link";
import type { ReactNode } from "react";
import { PausedSalesLink } from "@/components/paused-sales-link";
import { formatNaira } from "@/domain/products";
import { SalePriceCheck } from "@/components/sale-price-check";
import { loadHomeSellingPrices } from "@/lib/actions/home-selling-prices";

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
  const style = "group flex min-h-[4.25rem] min-w-0 items-center gap-2.5 rounded-xl border p-3 text-left no-underline sm:min-h-32 sm:flex-col sm:items-start sm:justify-between sm:gap-3 sm:rounded-2xl sm:p-4";
  const content = <>
    <span className={`inline-grid size-9 shrink-0 place-items-center rounded-lg sm:size-11 sm:rounded-xl ${available ? action.colour : "bg-stone-200 text-stone-600"}`}>
      <HomeIcon name={action.icon} size={20}/>
    </span>
    <span className="min-w-0 flex-1 sm:w-full sm:flex-initial">
      <strong className={`block text-[13px] font-bold leading-4 sm:text-base sm:leading-5 ${available ? "text-stone-950" : "text-stone-700"}`}>{action.title}</strong>
      <span className={`mt-1 block text-xs leading-4 text-stone-600 ${available ? "sr-only sm:not-sr-only" : ""}`}>
        {available ? target.note ?? action.description : target.reason}
      </span>
    </span>
    {available && <span className="hidden shrink-0 self-end text-emerald-800 sm:block"><HomeIcon name="arrow" size={17}/></span>}
  </>;
  return available
    ? <Link href={target.href} className={`${style} border-stone-200 bg-white hover:border-emerald-300 focus-visible:outline-emerald-700`}>{content}</Link>
    : <button type="button" disabled className={`${style} cursor-not-allowed border-stone-200 bg-stone-100`}>{content}</button>;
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

function SaleHero({ href, priceBusinessId }: { href: string | null; priceBusinessId?: string }) {
  const frame = "relative isolate flex min-h-[164px] flex-1 flex-col justify-between overflow-hidden rounded-[1.5rem] p-5 text-left sm:min-h-[310px] sm:p-7 md:min-h-[340px] xl:p-8";
  const callToAction = "inline-flex min-h-12 items-center gap-3 rounded-xl bg-white px-5 py-3 text-sm font-extrabold text-emerald-950 transition-colors sm:text-base";
  return (
    <div className={`${frame} ${href
      ? "bg-[#084b39] text-white shadow-[0_12px_28px_rgba(5,54,40,0.14)] hover:shadow-[0_16px_34px_rgba(5,54,40,0.2)]"
      : "border border-stone-200 bg-stone-100 text-stone-700"}`}>
      <span aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 -z-10 size-72 rounded-full border-[46px] border-white/[0.045] sm:size-96" />
      <span aria-hidden="true" className="pointer-events-none absolute -bottom-44 right-2 -z-10 size-80 rounded-full bg-emerald-300/[0.075] blur-2xl" />
      <div>
        <span className="hidden items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.13em] sm:inline-flex">
          <HomeIcon name="cart" size={16}/> Daily work
        </span>
        <span className="block max-w-[24ch] text-2xl font-extrabold leading-[1.1] tracking-[-0.035em] sm:mt-5 sm:text-[clamp(1.95rem,4.2vw,3.1rem)]">
          {href ? "Ready for your next sale?" : "Sales aren’t available yet"}
        </span>
        <span className={`mt-2 block max-w-md text-sm leading-5 sm:mt-3 sm:text-base sm:leading-6 ${href ? "text-emerald-100/90" : "text-stone-600"}`}>
          {href ? "Add drinks and take payment. Walk-ins welcome." : "You can still view this depot’s records, customers and stock."}
        </span>
      </div>
      <div className="mt-4 flex items-center justify-between gap-2.5 sm:mt-7 sm:gap-3">
        {href
          ? <Link href={href} className={`${callToAction} no-underline after:absolute after:inset-0 hover:bg-emerald-50 focus-visible:outline-white`}>
              Record a sale <HomeIcon name="arrow" size={19}/>
            </Link>
          : <button type="button" disabled aria-label="Sales aren’t available yet. Record a sale"
              className={`${callToAction} cursor-not-allowed opacity-70`}>
              Record a sale <HomeIcon name="arrow" size={19}/>
            </button>}
        <span className="ml-auto hidden text-right text-xs font-medium xl:block">Customer → Drinks → Payment</span>
        <SalePriceCheck source="home" saleAvailable={href !== null}
          loadPrices={loadHomeSellingPrices.bind(null, priceBusinessId ?? null)} />
      </div>
    </div>
  );
}

type TodaySales = { paid: number; value: number; count: number };

function MoneyHighlights({ recordsHref, snapshot, recordsLabel = "View sales", title = "Today’s money",
  paidLabel = "Money received", paidDescription = "Payments collected today, including old debts", compact = false,
}: {
  recordsHref: string; snapshot: TodaySales | null; recordsLabel?: string; title?: string;
  paidLabel?: string; paidDescription?: string; compact?: boolean;
}) {
  const metrics = snapshot && [
    { label: compact ? "Total sales" : "Sales value", detail: "Includes unpaid sales", value: snapshot.value, icon: "sales" },
    { label: paidLabel, detail: paidDescription, value: snapshot.paid, icon: "wallet" },
  ] as const;
  const linkLabel = snapshot
    ? `${snapshot.count.toLocaleString("en-NG")} ${snapshot.count === 1 ? "sale" : "sales"}`
    : recordsLabel;
  return <section aria-labelledby="money-heading" className="min-w-0">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2">
      <h2 id="money-heading" className="text-lg font-extrabold tracking-tight text-stone-950">{title}</h2>
      <Link href={recordsHref} aria-label={snapshot ? `${recordsLabel}, ${linkLabel}` : recordsLabel}
        className="group inline-flex min-h-11 items-center rounded-xl px-1 text-xs font-bold text-emerald-900 no-underline focus-visible:outline-2 focus-visible:outline-emerald-700">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3 py-1.5 group-hover:bg-emerald-50">
          {linkLabel}<HomeIcon name="arrow" size={15}/>
        </span>
      </Link>
    </div>
    {metrics === null ? <p role="status" className="rounded-2xl border border-stone-200 bg-white p-4 text-sm text-stone-700">
      Couldn’t load today’s totals. You can still open Records.
    </p> : <dl className="grid grid-cols-2 gap-2.5">
      {metrics.map(({ label, detail, value, icon }) => <div key={icon}
        className={`flex min-w-0 flex-col rounded-2xl border px-3 pb-3.5 pt-3 sm:p-3.5 ${icon === "wallet" ? "border-emerald-200 bg-emerald-50" : "border-stone-200 bg-white"}`}>
        <dt className="flex min-h-8 items-center justify-between gap-1.5 text-xs font-semibold leading-4 text-stone-700 sm:text-sm">
          <span>{label}</span>
          <span aria-hidden="true" className={`grid size-7 shrink-0 place-items-center rounded-lg text-emerald-900 ${icon === "wallet" ? "bg-white" : "bg-emerald-50"}`}>
            <HomeIcon name={icon} size={17}/>
          </span>
        </dt>
        <dd className="mt-auto pt-2.5 text-[clamp(1.25rem,6.25vw,1.625rem)] font-extrabold leading-tight tabular-nums tracking-tight text-emerald-950 [overflow-wrap:anywhere] sm:text-xl">
          {formatNaira(value)}
        </dd>
        <dd className={compact ? "sr-only" : "mt-1 text-xs leading-4 text-stone-600"}>{detail}</dd>
      </div>)}
    </dl>}
  </section>;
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
          <DepotMasthead name={shopName ?? "Your shop"}/>
          <h1 className="mt-4 break-words text-[clamp(1.9rem,4vw,2.75rem)] font-extrabold tracking-[-0.035em] text-stone-950">Your shop today</h1>
          <p className="mt-1 text-sm leading-6 text-stone-600">{dayLabel}</p>
        </div>
        {headerAction}
      </header>
      <div className="grid min-w-0 gap-5 md:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)] md:items-start md:gap-5">
        <section aria-label="Start a sale" className="flex min-w-0 flex-col gap-3 md:col-start-1 md:row-start-1">
          {sale}
        </section>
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

export function DepotDashboard({ businessId, businessName, ownerId, canResume, dayLabel, canSell, canSwitch, today, canReceive, canPay, canReturn, firstPriceCount = 0 }: {
  businessId: string; businessName: string; ownerId: string; canResume: boolean; dayLabel: string; canSell: boolean; canSwitch: boolean; today: TodaySales | null;
  canReceive: boolean; canPay: boolean; canReturn: boolean; firstPriceCount?: number;
}) {
  const base = `/businesses/${businessId}`;
  const targets: HomeTargets = {
    receive: canReceive ? { href: `${base}/stock/receive`, note: "Record a purchase" } : { reason: "Not available yet" },
    payment: canPay ? { href: `${base}/customers?task=payment` } : { reason: "Not available yet" },
    count: { reason: "Not ready yet" },
    empties: canReturn ? { href: `${base}/customers?task=returns`, note: "Find returns from deposit sales" } : { reason: "Not available yet" },
  };
  return <ShopHomeLayout dayLabel={dayLabel} shopName={businessName}
    headerAction={canSwitch && <Link href="/businesses" className="depot-flow-control">Switch depot <HomeIcon name="arrow" size={17}/></Link>}
    sale={<><SaleHero href={canSell ? `${base}/sales` : null} priceBusinessId={businessId}/>
      {canResume && <PausedSalesLink ownerId={ownerId} businessId={businessId} prominent/>}</>}
    money={{ recordsHref: `${base}/records?range=today`, recordsLabel: "View sales",
      title: "Today’s sales", paidLabel: "Paid for drinks", compact: true,
      paidDescription: "Drink payments only. Excludes deposits and old debt.", snapshot: today }}
    attention={firstPriceCount > 0 ? <section aria-labelledby="attention-heading">
      <h2 id="attention-heading" className="mb-3 text-lg font-extrabold tracking-tight sm:text-xl">Needs attention</h2>
      <div className="overflow-hidden rounded-2xl border border-amber-200">
        <AttentionRow href={`${base}/prices/manage?pending=1`} icon="warning" warm title="Set selling prices"
          description="These drinks are in Stock and won’t show in Sales until priced."
          value={`${firstPriceCount} ${firstPriceCount === 1 ? "drink" : "drinks"}`}/>
      </div>
    </section> : undefined}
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
