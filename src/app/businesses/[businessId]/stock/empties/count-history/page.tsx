import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { parseCountActivity, parseCountActivityCursor } from "@/domain/depot-crate-count-activity";
import { countActivityEnabled } from "@/domain/depot-crate-count-activity-visibility";
import { isUuid } from "@/domain/ids";
import { formatBusinessDate } from "@/domain/sales";
import { getDepotPageSession, readDepotPageMemberships } from "@/lib/businesses/depot-page-session";

type Query = { beforeDay?:string|string[]; beforeAt?:string|string[]; beforeId?:string|string[] };
export default async function DepotCountHistory({params,searchParams}: {
  params:Promise<{businessId:string}>;searchParams:Promise<Query>;
}) {
  const [{businessId},query]=await Promise.all([params,searchParams]);
  if(!countActivityEnabled()||!isUuid(businessId))notFound();
  const root="/businesses/"+businessId+"/stock/empties";
  const path=root+"/count-history";
  const cursor=parseCountActivityCursor({businessDate:query.beforeDay,recordedAt:query.beforeAt,requestId:query.beforeId});
  if(!cursor&&Object.keys(query).some(key=>["beforeDay","beforeAt","beforeId"].includes(key)))redirect(path);
  const {supabase,user,authError}=await getDepotPageSession();
  if(!user||authError)redirect("/sign-in?next="+encodeURIComponent(path));
  const memberships=await readDepotPageMemberships(supabase);
  if(memberships.error||!memberships.data?.some(row=>row.business_id===businessId&&row.member_kind==="owner"&&row.business_status==="active"))notFound();
  const rpc=supabase.rpc.bind(supabase) as unknown as (name:"owner_empty_crate_count_activity",
    args:{p_business_id:string;p_before_day:string|null;p_before_at:string|null;p_before_request:string|null}
  )=>Promise<{data:unknown;error:{code?:string}|null}>;
  const {data,error}=await rpc("owner_empty_crate_count_activity",{p_business_id:businessId,p_before_day:cursor?.businessDate??null,
    p_before_at:cursor?.recordedAt??null,p_before_request:cursor?.requestId??null});
  if(error?.code==="42501")notFound();
  const page=error?null:parseCountActivity(data);
  const ids=[...new Set(page?.events.map(event=>event.crateTypeId)??[])];
  const names=ids.length ? await supabase.from("crate_types").select("id,name").eq("business_id",businessId).in("id",ids) : null;
  const byId=new Map(names?.error?[]:(names?.data??[]).map(row=>[row.id,row.name]));
  const next=page?.next?path+"?"+new URLSearchParams({beforeDay:page.next.businessDate,beforeAt:page.next.recordedAt,beforeId:page.next.requestId}):null;

  return <section className="mx-auto w-full max-w-2xl min-w-0 space-y-4 pb-8">
    <Link href={root} className="depot-flow-control min-h-11 w-fit">
      <CustomerIcon name="chevron" className="size-4 rotate-180"/> Empties
    </Link>
    <header>
      <h1 className="text-2xl font-extrabold">Crate count history</h1>
      <p className="mt-1 text-sm text-[var(--review-muted)]">Past stock counts. Crates reserved for carrying orders aren’t included.</p>
    </header>
    {!page ? <p role="status">Couldn’t load counts. Try again.</p>
      : !page.events.length ? <p>No counts on this page.</p>
      : <ul aria-label="Recorded crate counts" className="divide-y divide-[var(--rule)]">
        {page.events.map(row=><li key={row.requestId} className="flex min-w-0 items-start gap-3 py-3">
          <CustomerIcon name="crate" className="mt-0.5 size-5 shrink-0 text-emerald-800"/>
          <div className="min-w-0 flex-1">
            <p className="break-words font-semibold">{byId.get(row.crateTypeId)??"Crate type unavailable"}</p>
            <time dateTime={row.businessDate} className="text-xs text-[var(--review-muted)]">{formatBusinessDate(row.businessDate)}</time>
            {!byId.has(row.crateTypeId)&&<p className="break-all text-xs text-[var(--review-muted)]">Type reference: {row.crateTypeId}</p>}
          </div>
          <p className="shrink-0 text-sm tabular-nums"><span className="sr-only">Previous: </span>{row.previous}
            <span className="mx-1" aria-hidden="true">→</span><span className="sr-only">, counted: </span><strong>{row.quantity}</strong>
          </p>
        </li>)}
      </ul>}
    {(cursor||next)&&<nav aria-label="Count history pages" className="flex gap-2">
      {cursor&&<Link className="depot-flow-control min-h-11" href={path}>Newest counts</Link>}
      {next&&<Link className="depot-flow-control min-h-11" href={next} prefetch={false}>Older counts</Link>}
    </nav>}
  </section>;
}
