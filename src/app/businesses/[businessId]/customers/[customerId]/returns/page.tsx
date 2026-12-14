import { readPackingServiceCapability } from "@/domain/packing-service-pending";
import { PackingServiceRecovery } from "./packing-service-recovery";
import { DisposablePackingRefundRow } from "./packing-refund-row";
import { DisposablePackingReturnRow } from "./packing-return-row";
import type { SupabaseClient } from "@supabase/supabase-js";
import { canWriteOriginalCheckoutRehearsal } from "@/domain/original-checkout-rehearsal";
import { Suspense } from "react";
import { DepotCustomerEmptiesOwed } from "@/components/depot-customer-empties-owed";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { GuidedDepositReturn } from "@/components/guided-deposit-return";
import { CustomerRefunds } from "@/components/customer-refunds";
import { parseCustomerRefundsDue } from "@/domain/customer-refunds-due";
import { CustomerIcon } from "@/components/customer-icon";
import { isUuid } from "@/domain/ids";
import { isConfiguredPackingAccountDepot } from "@/domain/packing-account-access";
import { readPackingCursor } from "@/domain/packing-account-summary";
import { parseDepositReturnReceipts } from "@/domain/deposit-return-receipts";
import { createClient } from "@/lib/supabase/server";

const kind = { "complete-set": "Full crate", "bare-crate": "Crate only", "loose-bottle": "Loose bottle" } as const;
const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;
const date = (iso: string) => new Intl.DateTimeFormat("en-NG",{
  day:"numeric",month:"short",year:"numeric",timeZone:"UTC",
}).format(new Date(`${iso}T12:00:00Z`));

function readPackingReturnPreview(value:unknown) {
  if (!Array.isArray(value)) return null;
  const rows: {crateTypeId:string;crateLabel:string;outstanding:number}[]=[];
  const types=new Set<string>();
  for(const row of value) {
    if(!row||typeof row.crateTypeId!=="string"||!isUuid(row.crateTypeId)||types.has(row.crateTypeId)||
      typeof row.crateLabel!=="string"||!row.crateLabel.trim()||
      !Number.isSafeInteger(row.outstanding)||row.outstanding<1) return null;
    types.add(row.crateTypeId);
    rows.push({crateTypeId:row.crateTypeId,crateLabel:row.crateLabel,outstanding:row.outstanding});
  }
  return rows;
}

function readPackingRefundPreview(value:unknown) {
  if(!Array.isArray(value)) return null;
  const rows: {returnId:string;amount:number;paid:boolean}[]=[];
  const seen=new Set<string>();
  for(const row of value) {
    if(!row||typeof row.returnId!=="string"||!isUuid(row.returnId)||seen.has(row.returnId)||
      !Number.isSafeInteger(row.amount)||row.amount<1||typeof row.paid!=="boolean") return null;
    seen.add(row.returnId);
    rows.push({returnId:row.returnId,amount:row.amount,paid:row.paid});
  }
  return rows;
}

export default async function CustomerReturnsPage({params,searchParams}:{
  params: Promise<{businessId:string;customerId:string}>;
  searchParams: Promise<{page?:string;openPage?:string;packingSale?:string;packingAccount?:string;packingAt?:string;packingAfterSale?:string;packingAfterType?:string}>;
}) {
  const {businessId,customerId}=await params;
  if (!isUuid(businessId)||!isUuid(customerId)) notFound();
  const query=await searchParams;
  const page=Number(query.page??"1"),openPage=Number(query.openPage??"1");
  if(![query.page??"1",query.openPage??"1"].every((x)=>/^\d{1,4}$/.test(x))||
    page<1||page>3334||openPage<1||openPage>3334) notFound();
  const supabase=await createClient();
  const {data:{user},error:authError}=await supabase.auth.getUser();
  if(authError||!user) redirect("/sign-in?next=%2Fbusinesses");
  const [history,open,capability,refunds]=await Promise.all([
    supabase.rpc("owner_customer_deposit_returns",{
      p_business_id:businessId,p_customer_id:customerId,p_offset:(page-1)*30,
    }),
    supabase.rpc("owner_customer_deposit_returns",{
      p_business_id:businessId,p_customer_id:customerId,p_offset:(openPage-1)*30,p_open_only:true,
    }),
    supabase.rpc("can_record_customer_deposit_return",{p_business_id:businessId}),
    supabase.rpc("owner_customer_refunds_due",{p_business_id:businessId,p_customer_id:customerId}),
  ]);
  const packingWriteRehearsal=canWriteOriginalCheckoutRehearsal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
    process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.GITHUB_ACTIONS,process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,businessId);
  const configuredPacking=isConfiguredPackingAccountDepot(businessId,process.env.DEPOTFLOW_PACKING_ACCOUNT_DEPOT);
  const packingSale=(packingWriteRehearsal||configuredPacking)&&typeof query.packingSale==="string"&&isUuid(query.packingSale) ? query.packingSale : null;
  const packingAccount=packingWriteRehearsal&&(packingSale!==null||query.packingAccount==="1");
  const canPaginatePacking=packingAccount||configuredPacking;
  const rehearsalWrite=packingWriteRehearsal&&!configuredPacking;
  const packingAfter=canPaginatePacking ? readPackingCursor({at:query.packingAt,saleId:query.packingAfterSale,crateTypeId:query.packingAfterType}) : null;
  if (canPaginatePacking && !packingAfter && [query.packingAt,query.packingAfterSale,query.packingAfterType].some(value=>value!==undefined)) notFound();
  const receipts=history.error?null:parseDepositReturnReceipts(history.data,businessId,customerId);
  const openReceipts=open.error?null:parseDepositReturnReceipts(open.data,businessId,customerId);
  if (!receipts||!openReceipts) notFound();
  const packingArgs=packingSale ? {p_business:businessId,p_customer:customerId,p_sale:packingSale} : null;
  const [packingPreview,packingRefundPreview,serviceCapability]=packingArgs ? await Promise.all([
    (supabase as SupabaseClient).rpc("owner_preview_packing_return",packingArgs),
    (supabase as SupabaseClient).rpc("owner_preview_packing_refunds",packingArgs),
    configuredPacking ? (supabase as SupabaseClient).rpc("owner_read_registered_packing_service",packingArgs) : null,
  ]) : [null,null,null];
  if (packingPreview?.error?.code==="42501"||packingRefundPreview?.error?.code==="42501") notFound();
  const service=serviceCapability&&!serviceCapability.error ? readPackingServiceCapability(serviceCapability.data) : null;
  const returnMode=rehearsalWrite ? "rehearsal" : service?.returns ? "registered" : null;
  const refundMode=rehearsalWrite ? "rehearsal" : service?.refunds ? "registered" : null;
  const packingRows=packingPreview&&!packingPreview.error ? readPackingReturnPreview(packingPreview.data) : null;
  const packingRefundRows=packingRefundPreview&&!packingRefundPreview.error ? readPackingRefundPreview(packingRefundPreview.data) : null;
  const refundsDue=refunds.error?null:parseCustomerRefundsDue(refunds.data);
  const base=`/businesses/${businessId}/customers`;
  const receiptsPath=`${base}/${customerId}/returns`;
  return <section className="mx-auto w-full max-w-xl space-y-4 pb-8">
    <Link href={base} className="depot-flow-control -ml-3">
      <CustomerIcon name="chevron" className="size-4 rotate-180" /> Customers
    </Link>
    <header className="flex min-w-0 items-center gap-3 pb-1">
      <span className="depot-identity-icon grid size-12 shrink-0 place-items-center rounded-2xl">
        <CustomerIcon name="return" className="size-6" />
      </span>
      <div className="min-w-0">
        <h1 id="return-screen-title" tabIndex={-1} className="text-[1.7rem] font-extrabold leading-tight tracking-tight">Return empties</h1>
        <p className="break-words text-sm text-[var(--review-muted)]">{receipts.customerName}</p>
      </div>
    </header>
    <Suspense><DepotCustomerEmptiesOwed businessId={businessId} customerId={customerId} initiallyOpen packingRehearsal={packingAccount} packingAfter={packingAfter} packingSale={packingSale} /></Suspense>
    {packingSale && <section aria-labelledby="carry-return-heading" className="border-b border-[var(--rule)] pb-3">
      <h2 id="carry-return-heading" className="font-bold">Carry crates from this sale</h2>
      {configuredPacking && <PackingServiceRecovery key={`${user.id}:${businessId}:${customerId}:${packingSale}`} scope={{businessId,customerId,saleId:packingSale,actorId:user.id}} />}
      {!packingRows ? <p role="status">Could not check the carry crates. Reload to try again.</p>
        : packingRows.length===0 ? <p>No carry crates still owed on this sale.</p>
        : <ul className="mt-1 space-y-1 text-sm">{packingRows.map(row=>returnMode
          ? <DisposablePackingReturnRow key={returnMode==="registered" ? `${row.crateTypeId}:${row.outstanding}` : row.crateTypeId} mode={returnMode} {...row} businessId={businessId} customerId={customerId}
              saleId={packingSale} actorId={user.id} />
          : <li key={row.crateTypeId} className="flex justify-between gap-3 py-1">
              <span>{row.crateLabel}</span><strong>{row.outstanding} owed</strong>
            </li>)}</ul>}
      {!packingRefundRows ? <p role="status">Could not check carry-crate refunds. Reload to try again.</p>
        : packingRefundRows.length>0 && <ul aria-label="Carry-crate refunds" className="mt-2 space-y-2 text-sm">{packingRefundRows.map(row=>refundMode
          ? <DisposablePackingRefundRow key={row.returnId} mode={refundMode} {...row} businessId={businessId} customerId={customerId}
              saleId={packingSale} actorId={user.id} />
          : <li key={row.returnId}>{row.paid ? "Carry-crate refund paid" : "Carry-crate refund due"}: <strong>{naira(row.amount)}</strong>.</li>)}</ul>}
      {((!returnMode && Boolean(packingRows?.length)) || (!refundMode && packingRefundRows?.some(row=>!row.paid))) &&
        <p className="mt-2 text-sm text-[var(--review-muted)]">{returnMode||refundMode ? "Some carry-crate records can only be viewed here for now." : "Carry-crate returns and refunds can only be viewed here for now."}</p>}
    </section>}
    <GuidedDepositReturn rows={openReceipts.items} moreReceipts={openReceipts.hasMore||openPage>1}
      recording={capability.data===true?{businessId,customerId,actorId:user.id}:null} refundsAvailable={refundsDue!==null} />
    {(openPage>1||openReceipts.hasMore) && <nav aria-label="Open receipt pages" className="flex gap-3">
      {openPage>1 && <Link className="depot-flow-control" href={`${receiptsPath}?openPage=${openPage-1}`}>Previous sales</Link>}
      {openReceipts.hasMore && openPage<3334 && <Link className="depot-flow-control" href={`${receiptsPath}?openPage=${openPage+1}`}>More sales</Link>}
    </nav>}
    {refundsDue && <CustomerRefunds refunds={refundsDue} businessId={businessId} customerId={customerId} actorId={user.id} />}
    <details className="group rounded-2xl border border-[var(--rule)] p-4">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-bold [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2"><CustomerIcon name="history" className="size-4" /> Return history</span> <CustomerIcon name="chevron" className="size-4 group-open:rotate-90" />
      </summary>
    {!receipts.items.length && <p className="rounded-2xl border border-[var(--rule)] p-4 text-sm">No returns to show.</p>}
    <ul className="grid gap-3">
      {receipts.items.map(row=>{
        const refundDue=row.creditEarned-row.payoutRecorded;
        const stillOwed=row.cratesStillOwed>0||row.bottlesStillOwed>0;
        return <li key={`${row.saleId}:${row.productId}:${row.kind}`}
          className="min-w-0 rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4 sm:p-5">
          <p className="text-xs font-semibold text-[var(--review-muted)]">{date(row.saleDate)}</p>
          <h2 className="mt-1 break-words font-extrabold">{row.productName}</h2>
          <p className="text-sm text-[var(--review-muted)]">{kind[row.kind]} · {naira(row.unitAmount)} original deposit per {row.kind==="complete-set"?"set":row.kind==="bare-crate"?"crate":"bottle"}</p>
          <dl className="mt-3 grid grid-cols-2 gap-3 rounded-xl bg-[var(--surface-soft)] p-3">
            <div><dt className="text-xs font-semibold">Crates still owed</dt><dd className="font-extrabold tabular-nums">{row.cratesStillOwed}</dd></div>
            <div><dt className="text-xs font-semibold">Bottles still owed</dt><dd className="font-extrabold tabular-nums">{row.bottlesStillOwed}</dd></div>
          </dl>
          <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-sm">
            {stillOwed && <p className="font-semibold text-amber-800">Empties still owed</p>}
            {refundDue>0 && <p className="font-bold text-emerald-800">Refund owed: {naira(refundDue)}</p>}
            {row.payoutRecorded>0 && <p className="text-[var(--review-muted)]">Refund paid: {naira(row.payoutRecorded)}</p>}
          </div>
        </li>;
      })}
    </ul>
    {(page>1||receipts.hasMore) && <nav aria-label="Receipt pages" className="flex gap-3">
      {page>1 && <Link className="depot-flow-control" href={`${receiptsPath}?page=${page-1}`}>Previous</Link>}
      {receipts.hasMore && page<3334 && <Link className="depot-flow-control" href={`${receiptsPath}?page=${page+1}`}>Next</Link>}
    </nav>}
    </details>
  </section>;
}
