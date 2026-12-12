import Link from "next/link";
import { useId, type ReactNode } from "react";
import { CustomerIcon } from "@/components/customer-icon";
import { formatNaira } from "@/domain/products";

type Identity = { name: string; phone?: string | null; subtitle?: string | null };
type Balances = { money: number | null; crates?: number | null; bottles?: number | null; held?: number };
type DirectoryBalances = { money?: number | null; crates?: number | null; bottles?: number | null; held?: number };
const card = "rounded-2xl border border-stone-200 bg-white";

export function CustomerDirectoryCards({ children }: { children: ReactNode }) {
  return <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-2 sm:gap-3">{children}</ul>;
}

function Attention({ value }: { value: boolean }) {
  return <span className={"shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold " +
    (value ? "bg-amber-100 text-amber-950" : "bg-emerald-100 text-emerald-900")}>
    {value ? "Needs attention" : "Nothing owed"}
  </span>;
}

const balanceAccents = {
  money: { icon: "bg-amber-50 text-amber-800", value: "text-amber-950" },
  crate: { icon: "bg-emerald-50 text-emerald-800", value: "text-emerald-950" },
  bottle: { icon: "bg-sky-50 text-sky-800", value: "text-sky-800" },
};

function DirectoryOwedBalance({ value, kind }: { value: number | null; kind: keyof typeof balanceAccents }) {
  const due = value !== null && value > 0;
  const label = kind === "money" ? "money owed" : `${kind}${value === 1 ? "" : "s"} owed`;
  const amount = value === null ? "Unknown" : kind === "money" ? formatNaira(value) : value;
  const accent = balanceAccents[kind];

  return <span title={value === null ? `${label}: unavailable` : label} className="flex min-w-0 items-start gap-1.5">
    <span className={`grid size-6 shrink-0 place-items-center rounded-md ${due ? accent.icon : "text-stone-500"}`}>
      <CustomerIcon name={kind} className="size-4"/>
    </span>
    <span className="min-w-0 pt-0.5">
      <strong className={`wrap-break-word ${due ? `font-semibold ${accent.value}` : "font-medium text-stone-600"} ${value === null ? "text-xs" : ""}`}>
        {amount}
      </strong>{" "}<span className="sr-only">{label}</span>
    </span>
  </span>;
}

export function CustomerDirectoryCard({ name, phone, subtitle, href, balances, attention, actionLabel }: Identity & {
  href: string; balances?: DirectoryBalances; attention?: boolean; actionLabel?: string;
}) {
  const balancesId = useId();
  return <li>
    <Link href={href} aria-label={`${actionLabel ?? "View account"} for ${name}`}
      aria-describedby={balances ? balancesId : undefined}
      className={`group flex min-h-12 h-full flex-col gap-2 rounded-xl border border-stone-200 bg-white px-3 py-2.5 no-underline transition-colors hover:bg-emerald-50/40 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-800 sm:px-4 sm:py-3`}>
      <span className="flex items-start gap-2">
        <span className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-2 gap-y-1">
          <span className="min-w-0 max-w-full">
            <span className="flex min-w-0 items-start gap-1.5">
              <CustomerIcon name="person" className="mt-0.5 size-4 shrink-0 text-stone-500 sm:mt-1"/>
              <strong className="min-w-0 wrap-break-word text-base leading-5 text-stone-950 sm:text-lg sm:leading-6">{name}</strong>
            </span>
            {subtitle && <span className="ml-[1.375rem] mt-0.5 block wrap-break-word text-xs text-stone-600 sm:text-sm">{subtitle}</span>}
            {phone && <span className="ml-[1.375rem] mt-0.5 flex min-w-0 items-center gap-1.5 text-xs tabular-nums text-stone-500 sm:text-sm">
              <CustomerIcon name="phone" className="size-3.5 shrink-0"/><span className="wrap-break-word">{phone}</span>
            </span>}
          </span>
          {attention !== undefined && <span className="sr-only">{attention ? "Needs attention" : "Nothing owed"}</span>}
        </span>
        <CustomerIcon name="chevron" className="mt-0.5 size-4 shrink-0 self-start text-stone-500 transition-transform group-hover:translate-x-0.5 group-hover:text-emerald-900"/>
      </span>
      {balances && <>
        <span id={balancesId} className={`grid gap-x-1.5 text-sm leading-5 text-stone-950 tabular-nums ${balances.money === undefined ? "grid-cols-2" : "grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)_minmax(0,1fr)]"}`}>
          {balances.money !== undefined && <DirectoryOwedBalance value={balances.money} kind="money"/>}
          {balances.crates !== undefined && <DirectoryOwedBalance value={balances.crates} kind="crate"/>}
          {balances.bottles !== undefined && <DirectoryOwedBalance value={balances.bottles} kind="bottle"/>}
        </span>
        {!!balances.held && <span className="self-start rounded-md bg-amber-50 px-1.5 py-0.5 text-xs font-semibold text-amber-900">
          {balances.held} {balances.held === 1 ? "wrong-empty return" : "wrong-empty returns"} held
        </span>}
      </>}
      {actionLabel && <span className="text-xs font-semibold text-emerald-900">{actionLabel}</span>}
    </Link>
  </li>;
}

export function CustomerAccountHeader({ name, phone, subtitle, archived, manageHref, compact }: Identity & {
  archived?: boolean; manageHref?: string; compact?: boolean;
}) {
  const contact = phone?.replace(/[^+0-9]/g, "");
  return <header className="flex items-start gap-3 border-b border-[var(--rule)] pb-3">
    <span className="depot-identity-icon grid size-10 shrink-0 place-items-center rounded-xl" aria-hidden="true">
      <CustomerIcon name="person" className="size-5"/>
    </span>
    <div className="min-w-0 flex-1">
      <h1 className={`m-0 wrap-break-word font-bold tracking-tight ${compact ? "text-2xl" : "text-2xl sm:text-3xl"}`}>{name}</h1>
      {subtitle && <p className="mt-0.5 break-words text-sm text-[var(--review-muted)]">{subtitle}</p>}
      {phone && <p className="mt-0.5 break-words text-sm tabular-nums text-[var(--review-muted)]">{phone}</p>}
    </div>
    <div className="flex shrink-0 items-center gap-1">
      {contact && <a href={`tel:${contact}`} aria-label={`Call ${name} at ${phone}`}
        className="depot-flow-control size-11 justify-center">
        <CustomerIcon name="phone" className="size-5"/>
      </a>}
      {manageHref && <Link href={manageHref} className="depot-flow-control min-h-11 gap-1 px-2 text-sm">
        <CustomerIcon name="edit" className="size-4 shrink-0"/> Manage
      </Link>}
      {archived && !manageHref && <span className="px-2 text-xs font-semibold">Archived</span>}
    </div>
  </header>;
}

export function CustomerAccountBalances({ money, crates, bottles, attention, deposit, compact, moneyUnavailable, breakdown }: Balances & {
  attention?: boolean; deposit?: number; compact?: boolean; moneyUnavailable?: boolean;
  breakdown?: Partial<Record<"money" | "crate" | "bottle", ReactNode>>;
}) {
  const tiles = [
    { label: "Money owed", icon: "money" as const, value: moneyUnavailable ? "Unavailable" : money === null ? "Not recorded" : formatNaira(money), highlight: (money ?? 0) > 0 },
    ...(crates === undefined ? [] : [{ label: "Empty crates owed", icon: "crate" as const, value: crates ?? "Unavailable" }]),
    ...(bottles === undefined ? [] : [{ label: "Empty bottles owed", icon: "bottle" as const, value: bottles ?? "Unavailable" }]),
  ];
  const oneLine = compact && tiles.length === 1 && attention === undefined && deposit === undefined;
  return <section aria-labelledby="customer-balances" className="min-w-0">
    <div className={oneLine ? "sr-only" : "mb-2 flex flex-wrap items-center justify-between gap-2"}>
      <h2 id="customer-balances" className="text-xl font-semibold">Current balances</h2>
      {attention !== undefined && <Attention value={attention}/>}
    </div>
    <div className={`grid gap-2 ${tiles.length > 1 ? "grid-cols-2 sm:grid-cols-3" : ""}`}>
      {tiles.map((tile, i) => {
        const detail = breakdown?.[tile.icon];
        const tone = "highlight" in tile && tile.highlight ? "due" : "neutral";
        const shell = `customer-account-balance min-w-0 rounded-xl border ${i === 0 && tiles.length > 1 ? "col-span-2 sm:col-span-1" : ""}`;
        const inset = `px-3 py-2.5 ${oneLine ? "flex flex-wrap items-center justify-between gap-x-3 gap-y-1" : ""}`;
        const body = <>
          <div data-balance-label className="flex items-center gap-2 text-sm font-semibold">
            <CustomerIcon name={tile.icon} className="size-4 shrink-0"/>{tile.label}
            {detail && <CustomerIcon name="chevron" className="ml-auto size-4 shrink-0 group-open/customer-tile:rotate-90"/>}
          </div>
          <p className={`max-w-full wrap-break-word font-bold tracking-tight tabular-nums ${oneLine ? "text-xl" : "mt-1 text-2xl sm:text-3xl"}`}>{tile.value}</p>
        </>;
        return detail ? <details key={tile.label} data-balance-tone={tone} className={`group/customer-tile ${shell}`}>
          <summary className={`list-none cursor-pointer rounded-xl [&::-webkit-details-marker]:hidden ${inset}`}>{body}</summary>
          <div className="mx-3 space-y-2 border-t border-[var(--rule)] py-2 text-xs">{detail}</div>
        </details> : <div key={tile.label} data-balance-tone={tone} className={`${shell} ${inset}`}>{body}</div>;
      })}
    </div>
    {deposit !== undefined && <p className="mt-2 px-1 text-sm text-stone-600">
      Deposit held: <strong className="text-stone-900">{formatNaira(deposit)}</strong>
      <span className="ml-1">· Kept separate from money owed.</span>
    </p>}
  </section>;
}

export function CustomerBalanceDetail({ label, value, icon, tone = "neutral", children, initiallyOpen = false }: {
  label: string; value: string; icon: "money" | "crate"; tone?: "due" | "neutral";
  children?: ReactNode; initiallyOpen?: boolean;
}) {
  const row = <>
    <span data-balance-label className="flex min-w-0 items-center gap-2 text-sm font-semibold">
      <CustomerIcon name={icon} className="size-4 shrink-0"/>{label}
    </span>
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 font-bold tabular-nums">
      <span className="min-w-0 wrap-break-word">{value}</span>
      {children && <CustomerIcon name="chevron" className="size-4 shrink-0 group-open/balance:rotate-90"/>}
    </span>
  </>;
  const shell = "customer-account-balance min-w-0 rounded-2xl border";
  const layout = "flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2";
  if (!children) return <div data-balance-tone={tone} className={`${shell} ${layout}`}>{row}</div>;
  return <details data-balance-tone={tone} open={initiallyOpen || undefined} className={`group/balance ${shell}`}>
    <summary className={`${layout} cursor-pointer list-none rounded-2xl [&::-webkit-details-marker]:hidden`}>{row}</summary>
    <div className="mx-4 space-y-3 border-t border-[var(--rule)] py-3 text-sm">{children}</div>
  </details>;
}

export function CustomerReturnActions({returnPath, canReturnEmpties, canReturnDeposits, alignEnd}: {
  returnPath: string; canReturnEmpties: boolean; canReturnDeposits: boolean; alignEnd: boolean;
}) {
  return canReturnEmpties && canReturnDeposits ? (
    <details className="group/returns">
      <summary className="secondary inline-flex min-h-11 cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <CustomerIcon name="return" className="size-4 shrink-0"/> Returns <CustomerIcon name="chevron" className="size-4 rotate-90 group-open/returns:-rotate-90"/>
      </summary>
      <div className={`absolute top-full z-10 mt-1 w-44 rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-1 shadow-lg ${alignEnd ? "right-0" : "left-0"}`}>
        <Link className="depot-flow-control flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm" href={`${returnPath}/receive`}><CustomerIcon name="empties-return" className="size-4 shrink-0"/> Return empties</Link>
        <Link className="depot-flow-control flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm" href={returnPath}><CustomerIcon name="deposit-return" className="size-4 shrink-0"/> Deposit returns</Link>
      </div>
    </details>
  ) : (canReturnEmpties || canReturnDeposits) ? (
    <Link className="secondary inline-flex min-h-11 items-center gap-2" href={canReturnEmpties ? `${returnPath}/receive` : returnPath}>
      <CustomerIcon name={canReturnEmpties ? "empties-return" : "deposit-return"} className="size-4 shrink-0"/>
      {canReturnEmpties ? "Return empties" : "Deposit returns"}
    </Link>
  ) : null;
}

export function CustomerAccountActivity({ description, moreHref, notice, emptyTitle, emptyDetail, children }: {
  description?: string; moreHref?: string; notice?: ReactNode; emptyTitle: string; emptyDetail?: string; children?: ReactNode;
}) {
  return <section aria-labelledby="customer-activity" className="min-w-0">
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id="customer-activity" className="text-xl font-semibold">Recent activity</h2>
        {description && <p className="mt-1 text-sm text-stone-600">{description}</p>}
      </div>
      {moreHref && <Link href={moreHref} className="depot-flow-control text-sm">View full history <CustomerIcon name="arrow" className="h-4 w-4"/></Link>}
    </div>
    {notice}
    {children ? <ol className={`divide-y divide-stone-100 overflow-hidden ${card}`}>{children}</ol> : !notice &&
      <div className={`${card} p-6`}>
        <CustomerIcon name="history" className="h-7 w-7 text-stone-400"/>
        <p className="mt-3 font-semibold">{emptyTitle}</p>
        {emptyDetail && <p className="mt-1 text-sm text-stone-600">{emptyDetail}</p>}
      </div>}
  </section>;
}

export function CustomerActivityRow({ kind, label, title, metadata, amount, href, compact }: {
  kind: string; label: string; title: string; metadata: ReactNode; amount?: ReactNode; href?: string | null; compact?: boolean;
}) {
  const icon = kind === "sale" ? "receipt" : kind === "payment" ? "money" : kind === "opening" ? "clipboard" : kind === "empties" ? "empties-return" : "history";
  if (compact) {
    const rowClass = "grid min-h-16 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-3 py-2.5 no-underline";
    const contents = <>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-soft)] text-[var(--foreground)]">
        <CustomerIcon name={icon} className="size-4.5"/>
      </span>
      <span className="min-w-0">
        <strong className="block wrap-break-word text-sm">{label}</strong>
        <span className="mt-0.5 block wrap-break-word text-xs text-[var(--review-muted)]">
          {title !== label && <>{title}{metadata && " · "}</>}{metadata}
        </span>
      </span>
      <span className="flex items-center gap-1.5">
        {amount && <strong className="max-w-[28vw] wrap-break-word text-right text-sm tabular-nums sm:max-w-40">{amount}</strong>}
        {href && <CustomerIcon name="chevron" className="size-4 shrink-0 text-[var(--review-muted)]"/>}
      </span>
    </>;
    return <li>{href
      ? <Link href={href} className={`${rowClass} hover:bg-[var(--surface-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px]`}>{contents}</Link>
      : <div className={rowClass}>{contents}</div>}</li>;
  }
  const className = "group flex min-h-20 items-start gap-3 px-4 py-4 no-underline";
  const content = <>
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-900">
      <CustomerIcon name={icon} className="h-5 w-5"/>
    </span>
    <span className="min-w-0 flex-1">
      <span className="block text-xs font-semibold text-emerald-900">{label}</span>
      <strong className="mt-1 block break-words text-sm text-stone-950">{title}</strong>
      <span className="mt-1 block text-xs text-stone-500">{metadata}</span>
      {amount && <span className="mt-1 block text-sm font-semibold text-emerald-900">{amount}</span>}
    </span>
    {href && <CustomerIcon name="arrow" className="mt-2 h-5 w-5 shrink-0 text-emerald-900"/>}
  </>;
  return <li>{href
    ? <Link href={href} className={`${className} hover:bg-stone-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-emerald-800`}>{content}</Link>
    : <div className={className}>{content}</div>}</li>;
}
