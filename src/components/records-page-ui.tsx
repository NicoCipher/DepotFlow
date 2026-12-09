import Link from "next/link";
import type { ReactNode } from "react";
import { RecordHistoryRow } from "@/components/record-history-row";
import { RecordsSearchForm } from "@/components/records-search-form";
import type { CustomerRecord } from "@/domain/records";
import { formatBusinessDate } from "@/domain/sales";

function RecordSaleLink({href,placement}:{href:string;placement:"heading"|"toolbar"}) {
  return <Link href={href} className={`primary shrink-0 gap-1 whitespace-nowrap !min-h-11 !px-2.5 !py-0 text-xs sm:!px-3 sm:text-sm ${placement==="heading" ? "min-[380px]:!hidden" : "!hidden min-[380px]:!inline-flex"}`}>
    <span aria-hidden="true" className="text-base leading-none">+</span> Record sale
  </Link>;
}

export function RecordsHeader({description,saleHref,eyebrow="Business history"}:{description:string;saleHref?:string|null;eyebrow?:string|null}) {
  return <header>
    {eyebrow&&<p className="text-[11px] font-bold uppercase tracking-[.15em] text-emerald-800">{eyebrow}</p>}
    <div className="flex items-center justify-between gap-3" data-records-title-row>
      <h1 className="mt-1 text-3xl font-extrabold tracking-tight sm:text-4xl">Records</h1>
      {saleHref && <RecordSaleLink href={saleHref} placement="heading"/>}
    </div>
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
    {saleHref && <RecordSaleLink href={saleHref} placement="toolbar"/>}
    <RecordsSearchForm path={path} query={query} fields={fields}/>
    {children}
  </div>;
}
