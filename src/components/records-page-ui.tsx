import Link from "next/link";
import type { ReactNode } from "react";
import { RecordHistoryRow } from "@/components/record-history-row";
import type { CustomerRecord } from "@/domain/records";
import { formatBusinessDate } from "@/domain/sales";

export function RecordsHeader({description,eyebrow="Business history"}:{description:string;eyebrow?:string|null}) {
  return <header>
    {eyebrow&&<p className="text-[11px] font-bold uppercase tracking-[.15em] text-emerald-800">{eyebrow}</p>}
    <h1 className="mt-1 text-3xl font-extrabold tracking-tight sm:text-4xl">Records</h1>
    <p className="mt-1.5 text-sm leading-6 text-[var(--review-muted)]">{description}</p>
  </header>;
}
export function RecordDayGroups({items,today,row}:{items:CustomerRecord[];today:string;row?:(item:CustomerRecord)=>ReactNode}) {
  const groups=new Map<string,CustomerRecord[]>();
  for(const item of items){
    const group=groups.get(item.day);
    if(group)group.push(item);
    else groups.set(item.day,[item]);
  }
  return <div className="space-y-4">
    {Array.from(groups,([day,entries])=>{
      const label=day===today?"Today":formatBusinessDate(day);
      return <section key={day} aria-label={label}>
        <div className="mb-2 flex items-center gap-2.5">
          <h3 className="text-xs font-extrabold uppercase tracking-[.11em] text-[var(--review-muted)]">{label}</h3>
          <div className="h-px flex-1 bg-[var(--rule)]"/>
        </div>
        <ul className="space-y-2">
          {entries.map(item=>row ? row(item) : <RecordHistoryRow key={item.kind+"-"+item.id} item={item}/>)}
        </ul>
      </section>;
    })}
  </div>;
}
export function RecordsSearch({path,query,fields,saleHref,children}:{path:string;query:string;fields:Record<string,string>;saleHref?:string|null;children?:ReactNode}) {
  return <div className="flex items-center gap-1.5 sm:gap-2" data-records-toolbar>
    {saleHref && <Link href={saleHref} aria-label="Record sale" className="primary shrink-0 gap-1 whitespace-nowrap !min-h-11 !px-2 !py-0 text-xs sm:!px-3 sm:text-sm">
      <span aria-hidden="true" className="text-base leading-none">+</span>
      <span className="min-[360px]:hidden">Sale</span><span className="hidden min-[360px]:inline">Record sale</span>
    </Link>}
    <form action={path} method="get" role="search" aria-label="Search saved records" className="flex min-w-0 flex-1 items-center rounded-xl border border-[var(--rule)] bg-[var(--surface)]">
      <label htmlFor="records-search" className="sr-only">Search customer or receipt</label>
      <input id="records-search" key={query} name="q" type="search" maxLength={120} defaultValue={query}
        enterKeyHint="search" placeholder="Search"
        className="!min-h-[42px] min-w-0 flex-1 !rounded-l-xl !rounded-r-none !border-0 !bg-transparent !py-0 !pl-2 !pr-0 !text-base !shadow-none sm:!pl-3"/>
      {Object.entries(fields).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}
      <button type="submit" aria-label="Search records" className="grid h-[42px] w-11 shrink-0 place-items-center rounded-r-xl text-[var(--review-muted)] hover:bg-emerald-50/40 hover:text-emerald-800">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="10.7" cy="10.7" r="6.7"/><path d="m16 16 5 5"/>
        </svg>
      </button>
    </form>
    {children}
  </div>;
}
