import Link from "next/link";
import { notFound } from "next/navigation";
import { PurchaseBreweryEmpties } from "@/components/purchase-brewery-empties";
import { CustomerIcon } from "@/components/customer-icon";
import { deliveryMoney, purchaseQuantity, purchaseReceiptBreweryTotals, readDeliveryReceipt, type DeliveryReceipt } from "@/domain/stock-deliveries";
import { purchasePackageLabel } from "@/domain/purchase-catalogue";
import { isUuid } from "@/domain/ids";
import { recordDate } from "@/domain/records";
import { formatBusinessDate } from "@/domain/sales";
import type { createClient } from "@/lib/supabase/server";

export type PurchaseRecordsQuery={day?:string;beforeDay?:string;beforeCreated?:string;beforeId?:string};
type StoredRecord={receipt:DeliveryReceipt;createdAt:string};

export function PurchaseRecordsLink({recordsPath}:{recordsPath:string}) {
  return <Link href={recordsPath+"/purchases"} className="depot-flow-control w-fit">
    <CustomerIcon name="receipt" className="size-4"/> Purchases
    <CustomerIcon name="chevron" className="size-4"/>
  </Link>;
}

function RecordReceipt({purchase,detailHref,initiallyOpen}: {purchase:DeliveryReceipt;detailHref?:string;initiallyOpen?:boolean}) {
  return <details open={initiallyOpen} className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-3">
    <summary className="flex min-h-14 cursor-pointer items-center gap-2 py-2 text-sm">
      <CustomerIcon name="receipt" className="size-5 shrink-0 text-emerald-800" />
      <span className="min-w-0 flex-1"><strong className="block">{formatBusinessDate(purchase.receivedOn)}</strong>
        <span className="text-xs text-[var(--review-muted)]">{purchase.lines.length} {purchase.lines.length===1 ? "drink" : "drinks"}</span></span>
      <strong className="shrink-0 tabular-nums">{deliveryMoney(purchase.total)}</strong>
      <CustomerIcon name="chevron" className="size-4 shrink-0"/>
    </summary>
    <ul className="divide-y divide-[var(--rule)] border-t border-[var(--rule)]" aria-label="Purchase receipt">
      {purchase.lines.map(line => {
        const unit=line.packKind ? purchasePackageLabel(line.packKind) : line.returnable===false ? "pack" : "crate";
        const exactFull = line.fullCratesOut === undefined ? undefined
          : line.fullCratesOut - (line.breweryReturnsOut ?? 0) - (line.alternateCratesOut ?? 0);
        const sent=[
          (exactFull ?? 0)>0 ? `${exactFull} matching full ${exactFull === 1 ? "empty" : "empties"}` : "",
          (line.extraCratesOut ?? 0)>0 ? `${line.extraCratesOut} extra empty ${line.extraCratesOut === 1 ? "crate" : "crates"}` : "",
          (line.emptyBottlesOut ?? 0)>0 ? `${line.emptyBottlesOut} loose ${line.emptyBottlesOut === 1 ? "empty" : "empties"}` : "",
        ].filter(Boolean);
        return <li key={line.productId} className="flex justify-between gap-3 py-3 text-sm">
          <div><strong>{line.name}</strong>
            <p className="text-xs text-[var(--review-muted)]">{purchaseQuantity(line.crates,line.looseBottles??0,line.bottlesPerCrate??1,line.returnable,line.packKind)} · {deliveryMoney(line.costPerCrate)}/{unit}</p>
            {line.returnable===true&&line.crates>0&&line.fullCratesOut===undefined
              &&<p className="text-xs text-[var(--review-muted)]">Full empties not itemized on this receipt</p>}
            {line.returnable===true&&line.crates>0&&line.fullCratesOut===0
              &&<p className="text-xs text-[var(--review-muted)]">No full empties sent</p>}
            {sent.length>0&&<p className="text-xs text-[var(--review-muted)]">{sent.join(" + ")} out</p>}
            {(line.alternateCratesOut??0)>0&&<p className="text-xs text-[var(--review-muted)]">{line.alternateCratesOut} × {line.alternateCrateName} used</p>}
          </div><strong className="shrink-0 tabular-nums">{deliveryMoney(line.subtotal)}</strong>
        </li>;
      })}
    </ul>
    <PurchaseBreweryEmpties groups={purchaseReceiptBreweryTotals(purchase.lines)} />
    <div className="border-t border-[var(--rule)] py-2">
      <p className="break-all text-xs text-[var(--review-muted)]">Reference: {purchase.id}</p>
      {detailHref&&<Link href={detailHref} prefetch={false} className="depot-flow-control mt-1 w-fit text-sm">
        <CustomerIcon name="receipt" className="size-4"/> Open receipt
      </Link>}
    </div>
  </details>;
}

function readPage(data:unknown): StoredRecord[]|null {
  if (!Array.isArray(data)||data.length>31) return null;
  const result:StoredRecord[]=[];
  for (const row of data) {
    const receipt=readDeliveryReceipt(row?.receipt);
    if (!receipt||!isUuid(receipt.id)||!recordDate(receipt.receivedOn)
        ||typeof row.createdAt!=="string"||!Number.isFinite(Date.parse(row.createdAt))) return null;
    result.push({receipt,createdAt:row.createdAt});
  }
  return result;
}

export async function PurchaseRecordsPage({db,businessId,query}:{
  db:Awaited<ReturnType<typeof createClient>>;
  businessId:string|null;
  query:PurchaseRecordsQuery;
}) {
  const base=businessId ? `/businesses/${businessId}` : "";
  const path=base+"/records/purchases";
  const day=recordDate(query.day);
  const allowLinks=purchaseReceiptLinksEnabled();
  const before=recordDate(query.beforeDay)&&typeof query.beforeCreated==="string"&&query.beforeCreated.length<=40
    &&Number.isFinite(Date.parse(query.beforeCreated))&&typeof query.beforeId==="string"&&isUuid(query.beforeId);
  const start=day ? `${path}?day=${day}` : path;
  const rpc=db.rpc.bind(db) as unknown as (name:string,args:Record<string,string|null>)=>Promise<{data:unknown;error:unknown}>;
  const {data,error}=await rpc("owner_purchase_records",{p_business_id:businessId,p_day:day,
    p_before_day:before ? query.beforeDay! : null,p_before_created:before ? query.beforeCreated! : null,
    p_before_id:before ? query.beforeId! : null});
  const rows=error?null:readPage(data);
  const tail=rows && rows.length>30 ? rows[29] : null;
  const next=tail ? `${path}?${new URLSearchParams({...(day?{day}:{}),beforeDay:tail.receipt.receivedOn,beforeCreated:tail.createdAt,beforeId:tail.receipt.id})}` : null;
  return <section className="mx-auto w-full max-w-3xl min-w-0 space-y-4 pb-10">
    <Link href={base+"/records"} className="depot-flow-control w-fit"><CustomerIcon name="chevron" className="size-4 rotate-180"/> Records</Link>
    <div className="flex items-center justify-between gap-2">
      <h1 className="text-2xl font-extrabold">Purchases</h1>
      <Link href={base+"/stock/receive"} className="depot-flow-control text-sm">Record purchase</Link>
    </div>
    <form action={path} className="flex flex-wrap items-end gap-2" aria-label="Purchase date filter">
      <label className="text-xs font-semibold">Purchase date<input type="date" name="day" defaultValue={day??""} className="block min-h-11"/></label>
      <button className="secondary min-h-11" type="submit">Filter</button>
      {day&&<Link href={path} className="depot-flow-control">Clear</Link>}
    </form>
    {!rows ? <p role="status" className="text-sm">Couldn’t load purchase receipts. Try again.</p>
      : !rows.length ? <p className="text-sm text-[var(--review-muted)]">No purchase receipts {day?"for this date":"yet"}.</p>
      : <div aria-label="Saved purchase receipts" className="space-y-2">{rows.slice(0,30).map(({receipt})=><RecordReceipt key={receipt.id} purchase={receipt} detailHref={allowLinks ? path+"/"+receipt.id+(day ? "?day="+day : "") : undefined}/>)}</div>}
    {(before||next)&&<nav aria-label="Purchase receipt pages" className="flex gap-2">
      {before&&<Link className="secondary" href={start}>Newest</Link>}
      {next&&<Link className="secondary" href={next}>Older receipts</Link>}
    </nav>}
  </section>;
}


// Leave links off until the exact read-only receipt RPC is verified separately.
export function purchaseReceiptLinksEnabled():boolean {
  return process.env.DEPOTFLOW_PURCHASE_RECEIPT_LINKS==="1";
}

export async function SavedPurchaseReceiptPage({db,businessId,receiptId,day}: {
  db:Awaited<ReturnType<typeof createClient>>;
  businessId:string|null;
  receiptId:string;
  day?:string;
}) {
  if (!purchaseReceiptLinksEnabled()||!isUuid(receiptId)) notFound();
  const path=(businessId ? "/businesses/"+businessId : "")+"/records/purchases";
  const filter=recordDate(day);
  const back=filter ? path+"?day="+filter : path;
  const rpc=db.rpc.bind(db) as unknown as (
    name:"owner_purchase_receipt",args:{p_business_id:string|null;p_request_id:string}
  )=>Promise<{data:unknown;error:unknown}>;
  const {data,error}=await rpc("owner_purchase_receipt",{p_business_id:businessId,p_request_id:receiptId});
  const row=data&&typeof data==="object"&&!Array.isArray(data)?readPage([data])?.[0]:null;
  if (error||!row||row.receipt.id.toLowerCase()!==receiptId.toLowerCase()) notFound();
  return <section className="mx-auto w-full max-w-3xl min-w-0 space-y-4 pb-10">
    <Link href={back} className="depot-flow-control w-fit">
      <CustomerIcon name="chevron" className="size-4 rotate-180"/> Purchases
    </Link>
    <h1 className="text-2xl font-extrabold">Purchase receipt</h1>
    <RecordReceipt purchase={row.receipt} initiallyOpen/>
  </section>;
}
