import { RecordsFilterPanel } from "@/components/records-filter-panel";
import { RecordDayGroups, RecordsHeader, RecordsSearch } from "@/components/records-page-ui";
import { getDepotPageSession, readDepotPageMemberships, depotPageSalesAvailable } from "@/lib/businesses/depot-page-session";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { RecordHistoryRow } from "@/components/record-history-row";
import { readCheckoutAccountReceipt } from "@/domain/account-receipt";
import { isUuid } from "@/domain/ids";
import { businessDateInLagos } from "@/domain/opening-business-date";
import { recordDate, recordDates, recordFilter, recordRanges, shiftRecordDay, type CustomerRecord } from "@/domain/records";

const pageSize = 30;
const safeReceipt = (n: unknown): n is string => typeof n === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(n);
const kinds = ["all", "sale", "payment", "empties", "opening"] as const;
type IndexedRow = {
  id:string; kind:"sale"|"payment"|"empties"|"opening"; source:"sale"|"payment"|"pickup"|"deposit"|"opening"; day:string; created_at:string;
  customer_id:string|null; customer_name:string|null; reference:string|null; amount:number; sets:number; crates:number; bottles:number; archived:boolean;
};
function readRecordIndex(value:unknown):IndexedRow[]|null {
  if(!Array.isArray(value)||value.length>31)return null;
  const sources={sale:"sale",payment:"payment",pickup:"empties",deposit:"empties",opening:"opening"} as const;
  const keys=new Set<string>();
  for(const x of value){
    if(!x||typeof x!=="object"||!isUuid(x.id)||!recordDate(x.day)||typeof x.created_at!=="string"||
      !Number.isFinite(Date.parse(x.created_at))||!Object.hasOwn(sources,x.source)||sources[x.source as keyof typeof sources]!==x.kind||
      typeof x.archived!=="boolean"||keys.has(x.source+":"+x.id)||![x.amount,x.sets,x.crates,x.bottles].every(n=>Number.isSafeInteger(n)&&n>=0))return null;
    if((x.kind==="empties"||x.kind==="opening")&&(!isUuid(x.customer_id)||typeof x.customer_name!=="string"||
      (x.reference!==null&&typeof x.reference!=="string")))return null;
    keys.add(x.source+":"+x.id);
  }
  return value as IndexedRow[];
}

const depotRanges = ["today", "yesterday", "7d", "30d", "all"] as const satisfies readonly (typeof recordRanges[number] | "yesterday")[];
const ranges = { today: "Today", yesterday: "Yesterday", "7d": "7 days", "30d": "30 days", all: "All time" } as const;

export default async function DepotRecordsPage({ params, searchParams }: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ kind?: string; range?: string; page?: string; q?: string; from?: string; to?: string }>;
}) {
  const [{ businessId }, query] = await Promise.all([params, searchParams]);
  if (!isUuid(businessId)) notFound();
  const base = `/businesses/${businessId}`;
  const path = `${base}/records`;
  const { supabase, user, authError } = await getDepotPageSession();
  if (authError || !user) redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  const { data: memberships, error: membershipError } = await readDepotPageMemberships(supabase);
  const depot = memberships?.find(row => row.business_id === businessId &&
    row.member_kind === "owner" && row.business_status === "active");
  if (membershipError || !depot) notFound();

  const kind = recordFilter(query.kind, kinds, "all");
  const range = recordFilter(query.range, depotRanges, "30d");
  const page = typeof query.page === "string" && /^[1-9][0-9]{0,3}$/.test(query.page) ? Number(query.page) : 1;
  const offset = (page - 1) * pageSize;
  const search=typeof query.q==="string"?query.q.trim().replace(/\s+/g," ").slice(0,120):"";
  const pattern=search ? JSON.stringify("%"+search.replace(/[\\%_*]/g,"\\$&")+"%") : null;
  const today = businessDateInLagos();
  const customDates=Boolean(query.from||query.to);
  const dates=range==="yesterday"&&!customDates?recordDates(shiftRecordDay(today,-1),"today")
    :recordDates(today,range==="yesterday"?"today":range,query.from,query.to);
  const {from,to}=dates;
  const href = (k = kind, r = range, p = 1, keepDates = true) => `${path}?${new URLSearchParams({ kind: k, range: r, page: String(p), ...(search?{q:search}:{}), ...(customDates&&keepDates?{from,to}:{}) })}`;

  const indexRequired=kind==="all"||kind==="empties"||kind==="opening";
  const indexResult=dates.valid&&indexRequired ? await (supabase.rpc.bind(supabase) as unknown as
    (name:string,args:Record<string,unknown>)=>Promise<{data:unknown;error:{code?:string}|null}>)
    ("owner_depot_records_index",{p_business_id:businessId,p_from:from,p_to:to,p_kind:kind,p_search:search,p_offset:offset}):null;
  const index=indexResult&&!indexResult.error ? readRecordIndex(indexResult.data) : null;
  const indexUnavailable=indexRequired&&indexResult?.error?.code==="PGRST202";
  const fallback=indexUnavailable&&kind==="all";
  const pageRefs=index?.slice(0,pageSize)??[];
  const saleRefs=pageRefs.filter(x=>x.kind==="sale").map(x=>x.id);
  const paymentRefs=pageRefs.filter(x=>x.kind==="payment").map(x=>x.id);
  const filter=pattern?`receipt_customer_name.ilike.${pattern},receipt_number.ilike.${pattern}`:null;
  const sales=supabase.from("sales").select("id,business_id,customer_id,business_date,created_at,receipt_customer_name,receipt_number,receipt_status,total_amount,paid_amount,payment_method,account_receipt")
      .eq("business_id",businessId);
  const payments=supabase.from("customer_payments").select("id,business_id,customer_id,business_date,created_at,receipt_customer_name,receipt_number,receipt_status,amount,owed_after,method")
      .eq("business_id",businessId);
  const [saleResult,paymentResult,canSell]=await Promise.all([
    !dates.valid ? null : saleRefs.length ? sales.in("id",saleRefs) : kind==="sale"||fallback ?
     (filter?sales.or(filter):sales).gte("business_date",from).lte("business_date",to)
       .order("business_date",{ascending:false}).order("created_at",{ascending:false}).order("id",{ascending:false}).range(offset,offset+pageSize):null,
    !dates.valid ? null : paymentRefs.length ? payments.in("id",paymentRefs) : kind==="payment" ?
      (filter?payments.or(filter):payments).gte("business_date",from).lte("business_date",to)
       .order("business_date",{ascending:false}).order("created_at",{ascending:false}).order("id",{ascending:false}).range(offset,offset+pageSize):null,
    depotPageSalesAvailable(supabase,businessId),
  ]);
  const saleRows=saleResult?.data??[];
  const paymentRows=paymentResult?.data??[];
  const returnedSales=new Set(saleRows.map(x=>x.id));
  const returnedPayments=new Set(paymentRows.map(x=>x.id));
  const rows=[...saleRows,...paymentRows];
  const failed=Boolean((indexRequired&&!index&&!fallback)||saleResult?.error||paymentResult?.error||
    (index&&(saleRefs.length!==saleRows.length||paymentRefs.length!==paymentRows.length||
      saleRefs.some(id=>!returnedSales.has(id))||paymentRefs.some(id=>!returnedPayments.has(id))))||
    rows.some(row=>row.business_id!==businessId||!isUuid(row.id)||!recordDate(row.business_date)));
  const visible=failed?[]:rows.slice(0,pageSize);
  // Records shows the later association separately from the name printed
  // on the original receipt. Query only this page's walk-in sale IDs.
  const walkInIds = visible.flatMap(row => "total_amount" in row && row.customer_id === null &&
    row.receipt_customer_name === "Walk-in customer" ? [row.id] : []);
  const walkInLinks = walkInIds.length
    ? await supabase.from("walk_in_sale_customers").select("sale_id,customer_id")
      .eq("business_id", businessId).in("sale_id", walkInIds) : null;
  const customerIds = [...new Set(walkInLinks?.data?.map(link => link.customer_id) ?? [])];
  const walkInCustomers = customerIds.length
    ? await supabase.from("customers").select("id,name").eq("business_id", businessId).in("id", customerIds) : null;
  const customerNames = new Map(walkInCustomers?.data?.map(customer => [customer.id, customer.name.trim()]));
  const linkedNames = new Map(walkInLinks?.data?.map(link => [link.sale_id, customerNames.get(link.customer_id)]));
  // Link only immutable receipt references for this depot, never similar
  // amounts or nearby timestamps. An unverified link stays unlabelled.
  const refs = [...new Set(visible.flatMap(row => {
    const value = "total_amount" in row
      ? readCheckoutAccountReceipt(row.account_receipt, row.total_amount, row.paid_amount)?.debtPaymentReference
      : row.receipt_number;
    return safeReceipt(value) ? [value] : [];
  }))];
  const linkedPayments = visible.some(row=>"total_amount" in row) && refs.length
    ? await supabase.from("customer_payments").select("business_id,customer_id,receipt_number,receipt_status,amount,method")
      .eq("business_id", businessId).in("receipt_number", refs).limit(2 * pageSize) : null;
  const linkedSales = visible.some(row=>!("total_amount" in row)) && refs.length
    ? await supabase.from("sales").select("id,business_id,customer_id,receipt_number,account_receipt,total_amount,paid_amount")
      .eq("business_id", businessId).in("account_receipt->>debtPaymentReference", refs).limit(2 * pageSize) : null;
  const linkageUnavailable = Boolean(linkedPayments?.error || linkedSales?.error);
  const commercial: CustomerRecord[] = visible.map(row => {
    const sale = "total_amount" in row;
    const received = sale ? row.paid_amount : row.amount;
    const amount = sale ? row.total_amount : 0;
    const account = sale ? readCheckoutAccountReceipt(row.account_receipt, amount, received) : null;
    const payments = sale && account?.debtPaymentReference && !linkedPayments?.error
      ? (linkedPayments?.data ?? []).filter(p => p.business_id === businessId &&
        p.customer_id === row.customer_id && p.receipt_number === account.debtPaymentReference &&
        p.amount === account.paidOld && p.method === account.oldDebtMethod) : [];
    const linkedPayment = payments.length === 1 ? payments[0] : null;
    const relatedSales = !sale && !linkedSales?.error ? (linkedSales?.data ?? []).filter(s => {
      const saved = readCheckoutAccountReceipt(s.account_receipt, s.total_amount, s.paid_amount);
      return s.business_id === businessId && s.customer_id === row.customer_id && isUuid(s.id) &&
        saved !== null && saved.debtPaymentReference === row.receipt_number && saved.paidOld === row.amount &&
        saved.oldDebtMethod === row.method;
    }) : [];
    const linkedSaleId = relatedSales.length === 1 ? relatedSales[0].id : null;
    const combined = linkedPayment?.receipt_status === "valid" ? account : null;
    return {
      id: row.id, day: row.business_date ?? to, created_at: row.created_at, kind:sale?"sale":"payment",
      customer_id: row.customer_id ?? "", customer_name: row.receipt_customer_name?.trim() || "Customer not recorded",
      business_name: null, receipt_number: row.receipt_number, method: sale ? row.payment_method : row.method,
      sale_total: amount, received, old_debt_paid: combined?.paidOld ?? 0,
      checkout_received: combined?.collected ?? received, checkout_balance: combined?.cd ?? null,
      linked_sale_id: linkedSaleId, linked_payment_voided: linkedPayment?.receipt_status === "voided", remaining: sale ? amount - received : row.owed_after,
      crates: 0, bottles: 0, held_crates: 0, held_bottles: 0,
      status: row.receipt_status === "voided" ? "voided" : !sale ? "received" : received === amount ? "paid" : received > 0 ? "partial" : "unpaid",
      detail: sale && row.receipt_number ? `${base}/sales/${row.id}/receipt` : linkedSaleId ? `${base}/sales/${linkedSaleId}/receipt` : "",
    };
  });
  const notes=new Map<string,string>();
  const bySource=new Map(commercial.map(row=>[row.kind+":"+row.id,row]));
  const items: CustomerRecord[]=failed ? [] : index ? pageRefs.flatMap(ref=>{
    if(ref.kind==="sale"||ref.kind==="payment"){
      const record=bySource.get(ref.kind+":"+ref.id);
      return record?[record]:[];
    }
    const key=ref.source+":"+ref.id;
    if(ref.source==="pickup")notes.set(key,[ref.sets? `${ref.sets} complete sets`:null,
      ref.crates?`${ref.crates} bare crates`:null,ref.bottles?`${ref.bottles} loose bottles`:null].filter(Boolean).join(" · ")||"Pickup recorded");
    if(ref.source==="deposit")notes.set(key,"Deposit return recorded");
    return [{
      id:key,kind:ref.kind,day:ref.day,created_at:ref.created_at,customer_id:ref.customer_id!,
      customer_name:ref.customer_name!,business_name:null,receipt_number:ref.reference,method:null,sale_total:0,
      received:ref.amount,old_debt_paid:0,checkout_received:0,checkout_balance:null,linked_sale_id:null,
      linked_payment_voided:false,remaining:ref.amount,crates:ref.crates,bottles:ref.bottles,
      held_crates:0,held_bottles:0,status:"recorded",
      detail:ref.archived?"":`${base}/customers/${ref.customer_id}/${ref.source==="pickup"?"returns/receive":ref.source==="deposit"?"returns":"pay"}`,
    }];
  }) : commercial;
  const hasMore=(index?.length??rows.length)>pageSize;
  const chip = (selected: boolean) => `inline-flex min-h-11 items-center rounded-xl px-3.5 text-sm font-bold no-underline ${selected ? "bg-emerald-900 text-white" : "border border-stone-200 bg-white text-emerald-900 hover:bg-emerald-50"}`;

  return <main className="mx-auto w-full max-w-3xl min-w-0 space-y-5 pb-10">
    <Link href={base} className="depot-flow-control -ml-3 mb-2 w-fit"><CustomerIcon name="chevron" className="size-4 rotate-180"/> Depot Home</Link>
    <RecordsHeader eyebrow={depot.business_name} description={indexUnavailable?"Find saved sales and debt payments for this depot.":"Find sales, debt payments, empties returns and opening balances."} saleHref={canSell?base+"/sales":null}/>
    <RecordsSearch path={path} query={search} fields={{kind,range,...(customDates?{from,to}:{})}}>
      <RecordsFilterPanel key={JSON.stringify({kind,range,from,to,search,customDates})} kind={kind} method="all"
        range={range} from={from} to={to} query={search} customDates={customDates} path={path}
        allowedKinds={indexUnavailable?["sale","payment"]:kinds} showPaymentMethod={false} showYesterday/>
    </RecordsSearch>
    {search&&<Link href={path+"?"+new URLSearchParams({kind,range,...(customDates?{from,to}:{})}).toString()} className="depot-flow-control">Clear search</Link>}
    <nav aria-label="Record type" className="flex flex-wrap gap-2">
      {!indexUnavailable&&<Link href={href("all")} aria-current={kind==="all"?"page":undefined} className={chip(kind==="all")}>All records</Link>}
      <Link href={href("sale")} aria-current={kind === "sale" ? "page" : undefined} className={chip(kind === "sale")}>Sales</Link>
      <Link href={href("payment")} aria-current={kind === "payment" ? "page" : undefined} className={chip(kind === "payment")}>Debt payments</Link>
      {!indexUnavailable&&<><Link href={href("empties")} aria-current={kind==="empties"?"page":undefined} className={chip(kind==="empties")}>Empties returned</Link>
      <Link href={href("opening")} aria-current={kind==="opening"?"page":undefined} className={chip(kind==="opening")}>Opening balances</Link></>}
    </nav>
    <nav aria-label="Record date range" className="flex flex-wrap gap-2">
      {depotRanges.map(r => <Link key={r} href={href(kind, r, 1, false)} className={chip(!customDates && range === r)}
        aria-current={!customDates && range === r ? "page" : undefined}>{ranges[r]}</Link>)}
    </nav>
    {(walkInLinks?.error || walkInCustomers?.error) && <p role="status" className="text-sm text-[var(--review-muted)]">Couldn’t check linked customer names. The original receipt names are shown.</p>}
    {linkageUnavailable && <p role="status" className="text-sm text-[var(--review-muted)]">Records are shown separately because checkout payment links couldn’t be checked right now.</p>}
    {!dates.valid ? <p role="alert" className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-4">{dates.error}</p> : failed ? <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">Couldn’t load this depot’s records. Refresh to try again.</p> :
      !items.length ? <p className="rounded-2xl border border-stone-200 bg-white p-4 text-sm text-stone-700">{search ? "No records match that customer or receipt." : !customDates && page === 1 && (kind==="sale"||kind==="payment") && (range === "today" || range === "yesterday")
        ? `No ${kind === "sale" ? "sales" : "debt payments"} dated ${range}. Try another date range if you’re looking for an older record.`
        : "No records found for this page and date range."}</p> :
      <RecordDayGroups items={items} today={today}
        row={item=><RecordHistoryRow key={item.kind+"-"+item.id} item={item} navigable={Boolean(item.detail)} detailHref={item.detail} recordNote={notes.get(item.id)}
          combinedAmountLabel="Drinks + debt paid" linkedCustomerName={linkedNames.get(item.id)}/>}/>}
    {!failed && (page > 1 || hasMore) && <nav aria-label="Record pages" className="flex flex-wrap gap-2">
      {page > 1 && <Link href={href(kind, range, page - 1)} className={chip(false)}>Newer records</Link>}
      {(rows?.length ?? 0) > pageSize && page < 9999 && <Link href={href(kind, range, page + 1)} className={chip(false)}>Older records</Link>}
    </nav>}
  </main>;
}
