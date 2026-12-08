import Link from "next/link";
import type { ReactNode } from "react";
import { CustomerIcon } from "@/components/customer-icon";
import { formatNaira } from "@/domain/products";

type Identity = { name: string; phone?: string | null; subtitle?: string | null };
type Balances = { money: number | null; crates?: number; bottles?: number; held?: number };
const card = "rounded-2xl border border-stone-200 bg-white";

export function CustomerDirectoryCards({ children }: { children: ReactNode }) {
  return <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{children}</ul>;
}

function Attention({ value }: { value: boolean }) {
  return <span className={"shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold " +
    (value ? "bg-amber-100 text-amber-950" : "bg-emerald-100 text-emerald-900")}>
    {value ? "Needs attention" : "Nothing owed"}
  </span>;
}

export function CustomerDirectoryCard({ name, phone, subtitle, href, balances, attention, actionLabel }: Identity & {
  href: string; balances?: Balances; attention?: boolean; actionLabel?: string;
}) {
  return <li>
    <Link href={href} aria-label={`${actionLabel ?? "View account"} for ${name}`}
      className={`group flex h-full flex-col ${card} p-4 no-underline transition-colors hover:border-emerald-400 hover:bg-emerald-50/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800 sm:p-5`}>
      <span className="flex flex-wrap items-start justify-between gap-3">
        <span className="min-w-0">
          <strong className="block break-words text-lg leading-6 text-stone-950">{name}</strong>
          {subtitle && <span className="mt-1 block break-words text-sm text-stone-600">{subtitle}</span>}
          {phone && <span className="mt-1 block text-sm text-stone-500">{phone}</span>}
        </span>
        {attention !== undefined && <Attention value={attention}/>}
      </span>
      {balances && <>
        <span className="mt-4 grid grid-cols-2 gap-3 border-t border-stone-100 pt-3">
          <span className="col-span-2">
            <span className="block text-xs font-medium text-stone-500">Money owed</span>
            <span className={`mt-0.5 block break-words text-xl font-bold tabular-nums ${(balances.money ?? 0) > 0 ? "text-amber-950" : "text-stone-900"}`}>
              {balances.money === null ? "Not recorded" : formatNaira(balances.money)}
            </span>
          </span>
          {balances.crates !== undefined && <span className="flex items-center gap-2 text-sm text-stone-700">
            <CustomerIcon name="crate" className="h-5 w-5 shrink-0 text-stone-500"/>
            <span><strong className="tabular-nums">{balances.crates}</strong> {balances.crates === 1 ? "crate" : "crates"} owed</span>
          </span>}
          {balances.bottles !== undefined && <span className="flex items-center gap-2 text-sm text-stone-700">
            <CustomerIcon name="bottle" className="h-5 w-5 shrink-0 text-stone-500"/>
            <span><strong className="tabular-nums">{balances.bottles}</strong> {balances.bottles === 1 ? "bottle" : "bottles"} owed</span>
          </span>}
        </span>
        {!!balances.held && <span className="mt-3 rounded-lg bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">
          {balances.held} {balances.held === 1 ? "wrong-empty return" : "wrong-empty returns"} held
        </span>}
      </>}
      <span className="mt-auto flex items-center justify-between gap-2 pt-4 text-sm font-semibold text-emerald-900">
        {actionLabel ?? "View account and activity"}
        <CustomerIcon name="arrow" className="h-5 w-5 shrink-0 transition-transform group-hover:translate-x-1"/>
      </span>
    </Link>
  </li>;
}

export function CustomerAccountHeader({ name, phone, subtitle, archived, manageHref }: Identity & {
  archived?: boolean; manageHref?: string;
}) {
  const contact = phone?.replace(/[^+0-9]/g, "");
  return <header className="mt-2 flex flex-wrap items-start justify-between gap-4">
    <div className="min-w-0 flex-1">
      <p className="mb-2 text-xs font-bold uppercase tracking-[0.12em] text-emerald-800">Customer account</p>
      <h1 className="break-words text-3xl font-bold tracking-tight sm:text-4xl">{name}</h1>
      {subtitle && <p className="mt-1 break-words text-stone-600">{subtitle}</p>}
      {(phone || archived) && <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-stone-700">
        {phone && <><CustomerIcon name="phone" className="h-4 w-4 text-stone-500"/>{phone}</>}
        {archived && <span className="rounded-full bg-stone-200 px-2 py-1 text-xs font-semibold text-stone-800">Archived</span>}
      </p>}
    </div>
    {(contact || manageHref) && <div className="flex w-full flex-wrap gap-2 sm:w-auto">
      {!!contact && <a href={`tel:${contact}`} className="secondary inline-flex min-h-11 flex-1 items-center justify-center gap-2 no-underline sm:flex-none">
        <CustomerIcon name="phone" className="h-4 w-4"/> Call
      </a>}
      {manageHref && <Link href={manageHref} className="secondary inline-flex min-h-11 flex-1 items-center justify-center no-underline sm:flex-none">Manage</Link>}
    </div>}
  </header>;
}

export function CustomerAccountBalances({ money, crates, bottles, attention, deposit }: Balances & {
  attention?: boolean; deposit?: number;
}) {
  const tiles = [
    { label: "Money owed", icon: "money" as const, value: money === null ? "Not recorded" : formatNaira(money), highlight: (money ?? 0) > 0 },
    ...(crates === undefined ? [] : [{ label: "Empty crates owed", icon: "crate" as const, value: crates }]),
    ...(bottles === undefined ? [] : [{ label: "Empty bottles owed", icon: "bottle" as const, value: bottles }]),
  ];
  return <section aria-labelledby="customer-balances" className="mt-6">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 id="customer-balances" className="text-xl font-semibold">Current balances</h2>
      {attention !== undefined && <Attention value={attention}/>}
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      {tiles.map(tile => <div key={tile.label} className={`${card} p-5 ${"highlight" in tile && tile.highlight ? "!border-amber-200 !bg-amber-50" : ""}`}>
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-700">
          <CustomerIcon name={tile.icon} className="h-5 w-5 text-emerald-800"/>{tile.label}
        </div>
        <p className="mt-2 break-words text-3xl font-bold tracking-tight tabular-nums text-stone-950">{tile.value}</p>
      </div>)}
    </div>
    {deposit !== undefined && <p className="mt-2 px-1 text-sm text-stone-600">
      Deposit held: <strong className="text-stone-900">{formatNaira(deposit)}</strong>
      <span className="ml-1">· Kept separate from money owed.</span>
    </p>}
  </section>;
}

export function CustomerAccountActivity({ description, moreHref, notice, emptyTitle, emptyDetail, children }: {
  description: string; moreHref?: string; notice?: ReactNode; emptyTitle: string; emptyDetail?: string; children?: ReactNode;
}) {
  return <section aria-labelledby="customer-activity" className="min-w-0">
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id="customer-activity" className="text-xl font-semibold">Recent activity</h2>
        <p className="mt-1 text-sm text-stone-600">{description}</p>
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

export function CustomerActivityRow({ kind, label, title, metadata, amount, href }: {
  kind: string; label: string; title: string; metadata: ReactNode; amount?: ReactNode; href?: string | null;
}) {
  const className = "group flex min-h-20 items-start gap-3 px-4 py-4 no-underline";
  const content = <>
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-900">
      <CustomerIcon name={kind === "payment" ? "money" : kind === "empties" ? "return" : "history"} className="h-5 w-5"/>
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
