import { customerEmptiesRpc } from "@/lib/depot/customer-empties-access";
import { Suspense } from "react";
import { DepotCustomerEmptiesOwed } from "@/components/depot-customer-empties-owed";
import { CustomerAccountActivity, CustomerAccountBalances, CustomerAccountHeader, CustomerActivityRow } from "@/components/customer-account-ui";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { formatNaira } from "@/domain/products";
import { formatBusinessDate } from "@/domain/sales";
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
  const [direct, linked, payments, returns, actualReturnAccess] = await Promise.all([
    supabase.from("sales").select(saleColumns).eq("business_id", businessId).eq("customer_id", customerId)
      .order("business_date", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).order("id").limit(limit),
    supabase.from("walk_in_sale_customers").select("sale_id").eq("business_id", businessId).eq("customer_id", customerId)
      .order("linked_at", { ascending: false }).order("sale_id").limit(limit),
    supabase.from("customer_payments").select("id,receipt_number,business_date,created_at,amount,receipt_status")
      .eq("business_id", businessId).eq("customer_id", customerId)
      .order("business_date", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).order("id").limit(limit),
    supabase.rpc("can_view_customer_deposit_returns", { p_business_id: businessId }),
    customerEmptiesRpc(supabase)("can_record_customer_empty_intake",{p_business_id:businessId}),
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
  const owed = balanceResult?.data?.amount ?? null;
  const canReturnEmpties = actualReturnAccess.data === true && !actualReturnAccess.error;
  const canReturnDeposits = returns.data === true && !returns.error;
  const showPayment = paymentAvailable && owed !== null && owed > 0;
  const returnLinks = <>
    {canReturnEmpties &&
      <Link className="secondary inline-flex min-h-11 items-center" href={`/businesses/${businessId}/customers/${customerId}/returns/receive`}>Return empties</Link>}
    {canReturnDeposits &&
      <Link className="secondary inline-flex min-h-11 items-center" href={`/businesses/${businessId}/customers/${customerId}/returns`}>{canReturnEmpties ? "Deposit returns" : "Return empties"}</Link>}
  </>;
  return (
    <section className="mx-auto w-full max-w-xl space-y-4 pb-8">
      <Link href={`/businesses/${businessId}/customers`} className="depot-flow-control">
        ← Customers
      </Link>
      <CustomerAccountHeader name={customerResult.data.name} phone={customerResult.data.phone} compact/>
      {paymentAvailable && <CustomerAccountBalances money={owed} compact/>}
      <Suspense><DepotCustomerEmptiesOwed businessId={businessId} customerId={customerId}/></Suspense>
      {!showPayment && (canReturnEmpties || canReturnDeposits) && <div className="flex flex-wrap gap-2" role="group" aria-label="Customer actions">{returnLinks}</div>}
      {!paymentAvailable ? (
        <p className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-4 text-sm text-[var(--review-muted)]">
          {paymentGateError ? "Payment information couldn’t load. Try again in a moment." : "Payments aren’t available for this depot yet."}
        </p>
      ) : (
        <>
          {showPayment ? (
            <BusinessCustomerPaymentForm
              businessId={businessId}
              customerId={customerId}
              requestId={randomUUID()}
              businessDate={lagosBusinessDate()}
              outstanding={owed}
              returnLinks={returnLinks}
            />
          ) : (
            <p className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-4 text-sm text-[var(--review-muted)]">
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
      <CustomerAccountActivity description="Sales and debt payments for this customer."
        emptyTitle="No sales or debt payments recorded yet."
        notice={historyIncomplete ? <p role="status" className="mb-2 text-sm text-amber-900">Some activity couldn’t load. Refresh to check again.</p> : undefined}>
        {activity.length ? activity.map(item =>
          <CustomerActivityRow key={`${item.title}:${item.id}`}
            kind={item.title === "Sale" ? "sale" : "payment"} label={item.title}
            title={item.reference ?? item.title} href={item.href}
            metadata={item.date ? formatBusinessDate(item.date) : null}
            amount={item.voided ? "Voided" : formatNaira(item.amount)}/>
        ) : null}
      </CustomerAccountActivity>
    </section>
  );
}
