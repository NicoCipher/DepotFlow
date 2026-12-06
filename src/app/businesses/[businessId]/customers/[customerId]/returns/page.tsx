import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { GuidedDepositReturn } from "@/components/guided-deposit-return";
import { CustomerIcon } from "@/components/customer-icon";
import { isUuid } from "@/domain/ids";
import { parseDepositReturnReceipts } from "@/domain/deposit-return-receipts";
import { createClient } from "@/lib/supabase/server";

const kind = { "complete-set": "Complete crate set", "bare-crate": "Bare crate", "loose-bottle": "Loose bottle" } as const;
const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;
const date = (iso: string) => new Intl.DateTimeFormat("en-NG",{
  day:"numeric",month:"short",year:"numeric",timeZone:"UTC",
}).format(new Date(`${iso}T12:00:00Z`));

export default async function CustomerReturnsPage({params,searchParams}:{
  params: Promise<{businessId:string;customerId:string}>;
  searchParams: Promise<{page?:string;openPage?:string}>;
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
  const [history,open]=await Promise.all([
    supabase.rpc("owner_customer_deposit_returns",{
      p_business_id:businessId,p_customer_id:customerId,p_offset:(page-1)*30,
    }),
    supabase.rpc("owner_customer_deposit_returns",{
      p_business_id:businessId,p_customer_id:customerId,p_offset:(openPage-1)*30,p_open_only:true,
    }),
  ]);
  const receipts=history.error?null:parseDepositReturnReceipts(history.data,businessId,customerId);
  const openReceipts=open.error?null:parseDepositReturnReceipts(open.data,businessId,customerId);
  if (!receipts||!openReceipts) notFound();
  const base=`/businesses/${businessId}/customers`;
  const receiptsPath=`${base}/${customerId}/returns`;
  return <section className="mx-auto w-full max-w-2xl space-y-4 pb-8">
    <Link href={base} className="depot-flow-control -ml-3">
      <CustomerIcon name="chevron" className="size-4 rotate-180" /> Customers
    </Link>
    <header className="depot-identity-card rounded-2xl border p-4 sm:p-5">
      <p className="depot-identity-eyebrow text-xs font-extrabold uppercase">Customer account</p>
      <h1 className="mt-1 text-2xl font-extrabold">Empty returns</h1>
      <p className="mt-2 break-words text-sm font-medium">{receipts.customerName}</p>
    </header>
    <GuidedDepositReturn rows={openReceipts.items} moreReceipts={openReceipts.hasMore||openPage>1} />
    {(openPage>1||openReceipts.hasMore) && <nav aria-label="Open receipt pages" className="flex gap-3">
      {openPage>1 && <Link className="depot-flow-control" href={`${receiptsPath}?openPage=${openPage-1}`}>Earlier page of open receipts</Link>}
      {openReceipts.hasMore && openPage<3334 && <Link className="depot-flow-control" href={`${receiptsPath}?openPage=${openPage+1}`}>More open receipts</Link>}
    </nav>}
    <details className="group rounded-2xl border border-[var(--rule)] p-4">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-bold [&::-webkit-details-marker]:hidden">
        Deposit receipt history <CustomerIcon name="chevron" className="size-4 group-open:rotate-90" />
      </summary>
    {!receipts.items.length && <p className="rounded-2xl border border-[var(--rule)] p-4 text-sm">No deposit receipts on this page.</p>}
    <ul className="grid gap-3">
      {receipts.items.map(row=>{
        const refundDue=row.creditEarned-row.payoutRecorded;
        const stillOwed=row.cratesStillOwed>0||row.bottlesStillOwed>0;
        return <li key={`${row.saleId}:${row.productId}:${row.kind}`}
          className="min-w-0 rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4 sm:p-5">
          <p className="text-xs font-semibold text-[var(--review-muted)]">{date(row.saleDate)} · Sale {row.saleId.slice(-8).toUpperCase()}</p>
          <h2 className="mt-1 break-words font-extrabold">{row.productName}</h2>
          <p className="text-sm text-[var(--review-muted)]">{kind[row.kind]} · {naira(row.unitAmount)} original deposit per {row.kind==="complete-set"?"set":row.kind==="bare-crate"?"crate":"bottle"}</p>
          <dl className="mt-3 grid grid-cols-2 gap-3 rounded-xl bg-[var(--surface-soft)] p-3">
            <div><dt className="text-xs font-semibold">Crates still owed</dt><dd className="font-extrabold tabular-nums">{row.cratesStillOwed}</dd></div>
            <div><dt className="text-xs font-semibold">Bottles still owed</dt><dd className="font-extrabold tabular-nums">{row.bottlesStillOwed}</dd></div>
          </dl>
          <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-sm">
            {stillOwed && <p className="font-semibold text-amber-800">Waiting for matching empties</p>}
            {refundDue>0 && <p className="font-bold text-emerald-800">Refund owed: {naira(refundDue)}</p>}
            {row.payoutRecorded>0 && <p className="text-[var(--review-muted)]">Payout recorded: {naira(row.payoutRecorded)}</p>}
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
