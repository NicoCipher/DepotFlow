import Link from "next/link";
import type { ReactNode } from "react";
import { RecordHistoryRow } from "@/components/record-history-row";
import type { CustomerRecord } from "@/domain/records";
import { formatBusinessDate } from "@/domain/sales";

export function RecordsHeader({description,saleHref,eyebrow="Business history"}:{description:string;saleHref?:string|null;eyebrow?:string|null}) {
  return <header className="flex flex-wrap items-end justify-between gap-3">
    <div>{eyebrow&&<p className="text-[11px] font-bold uppercase tracking-[.15em] text-emerald-800">{eyebrow}</p>}
    <h1 className="mt-1 text-3xl font-extrabold tracking-tight sm:text-4xl">Records</h1>
    <p className="mt-1.5 text-sm leading-6 text-[var(--review-muted)]">{description}</p></div>
    {saleHref&&<Link href={saleHref} className="primary gap-2 text-sm"><span aria-hidden="true" className="text-lg">+</span> Record sale</Link>}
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
        <ul className="divide-y divide-[var(--rule)] overflow-hidden rounded-2xl border border-[var(--rule)] bg-[var(--surface)]">
          {entries.map(item=>row ? row(item) : <RecordHistoryRow key={item.kind+"-"+item.id} item={item}/>)}
        </ul>
      </section>;
    })}
  </div>;
}
export function RecordsSearch({path,query,fields,children}:{path:string;query:string;fields:Record<string,string>;children?:ReactNode}) {
  return <div className="flex items-stretch gap-2" role="search" aria-label="Search saved records">
    <form action={path} method="get" className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-3">
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="shrink-0 text-[var(--review-muted)]">
        <circle cx="10.7" cy="10.7" r="6.7"/><path d="m16 16 5 5"/>
      </svg>
      <label htmlFor="records-search" className="sr-only">Search customer or receipt</label>
      <input id="records-search" key={query} name="q" type="search" maxLength={120} defaultValue={query}
        placeholder="Search customer or receipt"
        className="min-h-12 min-w-0 flex-1 !rounded-none !border-0 !bg-transparent !px-0 !py-2 !text-sm !shadow-none"/>
      {Object.entries(fields).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}
      <button type="submit" aria-label="Search records" className="grid size-10 shrink-0 place-items-center rounded-lg bg-emerald-900 text-white hover:bg-emerald-800">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 12h15m-6-6 6 6-6 6"/></svg>
      </button>
    </form>
    {children}
  </div>;
}
