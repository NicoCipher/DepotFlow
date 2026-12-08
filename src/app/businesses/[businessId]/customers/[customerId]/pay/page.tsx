import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { formatNaira } from "@/domain/products";
import { formatBusinessDate } from "@/domain/sales";
import { parseCustomerRefundsDue } from "@/domain/customer-refunds-due";
import { parseDepositReturnReceipts } from "@/domain/deposit-return-receipts";
import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";
import { BusinessCustomerPaymentForm } from "./payment-form";
import { BroughtForwardForm } from "./brought-forward-form";

function lagosBusinessDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

export default async function BusinessCustomerPaymentPage({
  params,
}: {
  params: Promise<{ businessId: string; customerId: string }>;
}) {
  const { businessId, customerId } = await params;
  if (!isUuid(businessId) || !isUuid(customerId)) notFound();

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");

  const { data: businesses, error: listError } =
    await supabase.rpc("list_my_businesses_for_setup");
  const business = businesses?.find((item) =>
    item.business_id === businessId &&
    item.member_kind === "owner" &&
    item.business_status === "active"
  );
  if (listError || !business) notFound();

  const { data: canRecordPayment, error: paymentGateError } = await supabase.rpc(
    "can_record_business_customer_payment",
    { p_business_id: businessId },
  );
  // Viewing an owned customer's profile must not depend on whether this
  // depot can collect payments. Keep the ledger and payment form gated.
  const paymentAvailable = !paymentGateError && canRecordPayment === true;
  const customerResult = await supabase.from("customers")
    .select("id,business_id,name,phone")
    .eq("id", customerId).eq("business_id", businessId)
    .is("archived_at", null).maybeSingle();
  if (customerResult.error || !customerResult.data ||
      customerResult.data.business_id !== businessId) notFound();

  const openingAccess = await supabase.rpc("can_view_pilot_brought_forward", { p_business_id: businessId });
  const priorEntry = openingAccess.data === true && !openingAccess.error ? await supabase
    .from("customer_opening_balances").select("amount,business_date")
    .eq("business_id", businessId).eq("customer_id", customerId).maybeSingle() : null;
  const balanceResult = paymentAvailable
    ? await supabase.from("money_owed")
      .select("amount,business_id,customer_id")
      .eq("business_id", businessId).eq("customer_id", customerId)
      .maybeSingle()
    : null;
  if (balanceResult?.error ||
      (balanceResult?.data && (balanceResult.data.business_id !== businessId ||
        balanceResult.data.customer_id !== customerId))) {
    throw new Error("Could not verify this customer's balance.");
  }

  const limit = 10;
  const saleColumns = "id,receipt_number,business_date,created_at,total_amount,receipt_status";
  const [direct, linked, payments, returns] = await Promise.all([
    supabase.from("sales").select(saleColumns).eq("business_id", businessId).eq("customer_id", customerId)
      .order("business_date", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).order("id").limit(limit),
    supabase.from("walk_in_sale_customers").select("sale_id").eq("business_id", businessId).eq("customer_id", customerId)
      .order("linked_at", { ascending: false }).order("sale_id").limit(limit),
    supabase.from("customer_payments").select("id,receipt_number,business_date,created_at,amount,receipt_status")
      .eq("business_id", businessId).eq("customer_id", customerId)
      .order("business_date", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).order("id").limit(limit),
    supabase.rpc("can_view_customer_deposit_returns", { p_business_id: businessId }),
  ]);
  const saleIds = linked.data?.map(row => row.sale_id) ?? [];
  const attached = saleIds.length > 0 ? await supabase.from("sales").select(saleColumns)
    .eq("business_id", businessId).is("customer_id", null).in("id", saleIds) : null;
  const historyIncomplete = Boolean(direct.error || linked.error || attached?.error || payments.error ||
    (saleIds.length && attached?.data?.length !== saleIds.length));
  const sales = new Map([...(direct.data ?? []), ...(attached?.data ?? [])].map(sale => [sale.id, sale]));
  const activity = [
    ...Array.from(sales.values(), sale => ({
      id: sale.id, title: "Sale", amount: sale.total_amount, date: sale.business_date, createdAt: sale.created_at,
      reference: sale.receipt_number, voided: sale.receipt_status === "voided",
      href: `/businesses/${businessId}/sales/${sale.id}/receipt`,
    })),
    ...(payments.data ?? []).map(payment => ({
      id: payment.id, title: "Debt payment", amount: payment.amount, date: payment.business_date, createdAt: payment.created_at,
      reference: payment.receipt_number, voided: payment.receipt_status === "voided", href: null,
    })),
  ].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") ||
      (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || a.id.localeCompare(b.id)).slice(0, limit);
  const canViewReturns = returns.data === true && !returns.error;
  const returnHref = `/businesses/${businessId}/customers/${customerId}/returns`;
  const [openReturns, refundable] = canViewReturns ? await Promise.all([
    supabase.rpc("owner_customer_deposit_returns", { p_business_id: businessId,
      p_customer_id: customerId, p_offset: 0, p_open_only: true }),
    supabase.rpc("owner_customer_refunds_due", { p_business_id: businessId, p_customer_id: customerId }),
  ]) : [null, null];
  const open = openReturns && !openReturns.error ? parseDepositReturnReceipts(openReturns.data, businessId, customerId) : null;
  const refunds = refundable && !refundable.error ? parseCustomerRefundsDue(refundable.data) : null;
  const hasOpen = open?.items.some(item => item.cratesStillOwed > 0 || item.bottlesStillOwed > 0) === true;
  const refundTotal = refunds && refunds.length <= 20 ? refunds.reduce((n, item) => n + item.amount, 0) : null;
  const owed = balanceResult?.data?.amount ?? null;
  return (
    <section className="mx-auto w-full max-w-xl space-y-5 pb-8">
      <Link href={`/businesses/${businessId}/customers`} className="depot-flow-control">
        ← Customers
      </Link>
      <header className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-widest text-emerald-800">
          {business.business_name} · Customer account
        </p>
        <h1 className="text-2xl font-extrabold">{customerResult.data.name}</h1>
        <p className="text-sm text-stone-600">{customerResult.data.phone}</p>
      </header>
      {!paymentAvailable ? (
        <p className="rounded-xl bg-stone-50 p-4 text-sm text-stone-700">
          {paymentGateError ? "Payment information couldn’t load. Try again in a moment." : "Payments aren’t available for this depot yet."}
        </p>
      ) : (
        <>
          <section className="rounded-2xl border border-stone-200 bg-stone-50 p-4">
            <p className="text-sm font-semibold text-stone-600">Outstanding debt</p>
            <p className="mt-1 text-3xl font-bold tabular-nums">
              {owed === null ? "Not recorded" : formatNaira(owed)}
            </p>
          </section>
          {owed !== null && owed > 0 ? (
            <BusinessCustomerPaymentForm
              businessId={businessId}
              customerId={customerId}
              customerName={customerResult.data.name}
              requestId={randomUUID()}
              businessDate={lagosBusinessDate()}
              outstanding={owed}
            />
          ) : (
            <p className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900">
              {owed === null ? "No money balance has been entered for this customer." : "No money is currently owed."}
            </p>
          )}
        </>
      )}
      {priorEntry?.data && <section aria-label="Opening balance" className="rounded-2xl border border-[var(--rule)] p-4 text-sm">
        <h2 className="font-extrabold">Old balance recorded</h2>
        <p>{formatNaira(priorEntry.data.amount)} · {formatBusinessDate(priorEntry.data.business_date)}</p>
      </section>}
      {priorEntry && !priorEntry.error && !priorEntry.data && !balanceResult?.data &&
        !historyIncomplete && !activity.length && !saleIds.length &&
        <BroughtForwardForm businessId={businessId} customerId={customerId} requestId={randomUUID()} today={lagosBusinessDate()}/>}
      {canViewReturns && <section aria-label="Empties and refunds" className="space-y-3 rounded-2xl border border-[var(--rule)] p-4">
        <h2 className="font-extrabold">Empties and refunds</h2>
        {hasOpen && <p className="text-sm text-stone-700">This customer still has empties to return from deposit sales.</p>}
        {!!refunds?.length && <p className="text-sm font-semibold text-stone-900">
          {refundTotal !== null && Number.isSafeInteger(refundTotal)
            ? `Refund to pay: ${formatNaira(refundTotal)}`
            : "Refunds are ready to pay."}
        </p>}
        {(!open || !refunds) && <p className="text-sm text-stone-600">Some return or refund information couldn’t load.</p>}
        <div className="flex flex-wrap gap-2">
          <Link className="secondary inline-flex min-h-11 items-center" href={returnHref}>Return empties</Link>
          {!!refunds?.length && <Link className="depot-flow-control" href={`${returnHref}#refunds`}>View refunds</Link>}
        </div>
      </section>}
      <section aria-labelledby="recent-customer-activity" className="space-y-2 rounded-2xl border border-[var(--rule)] p-4">
        <h2 id="recent-customer-activity" className="font-extrabold">Recent activity</h2>
        {historyIncomplete && <p role="status" className="text-sm text-amber-900">Some activity couldn’t load. Refresh to check again.</p>}
        {!historyIncomplete && activity.length === 0 && <p className="text-sm text-stone-600">No sales or debt payments recorded yet.</p>}
        {activity.length > 0 && <ul className="divide-y divide-[var(--rule)]">
          {activity.map(item => {
            const details = <>
              <span className="min-w-0">
                <strong className="block text-sm">{item.title}</strong>
                <span className="block break-words text-xs text-stone-600">
                  {[item.date ? formatBusinessDate(item.date) : null, item.reference].filter(Boolean).join(" · ")}
                </span>
              </span>
              <strong className="text-sm tabular-nums">{item.voided ? "Voided" : formatNaira(item.amount)}</strong>
            </>;
            return <li key={`${item.title}:${item.id}`}>
              {item.href ?
                <Link className="depot-flow-control flex min-h-12 w-full items-center justify-between gap-2" href={item.href}>{details}</Link> :
                <div className="flex min-h-12 items-center justify-between gap-2 px-3 py-2">{details}</div>}
            </li>;
          })}
        </ul>}
      </section>
    </section>
  );
}
