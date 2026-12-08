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

  const linked = await supabase.from("walk_in_sale_customers").select("sale_id")
    .eq("business_id", businessId).eq("customer_id", customerId)
    .order("linked_at", { ascending: false }).order("sale_id").limit(10);
  const saleIds = linked.data?.map(row => row.sale_id) ?? [];
  const history = saleIds.length > 0 ? await supabase.from("sales")
    .select("id,receipt_number,business_date,total_amount,receipt_status")
    .eq("business_id", businessId).in("id", saleIds)
    .order("business_date", { ascending: false }).order("id") : null;
  const owed = balanceResult?.data?.amount ?? 0;
  return (
    <section className="mx-auto w-full max-w-xl space-y-5 pb-8">
      <Link href={`/businesses/${businessId}/customers`} className="quiet-link">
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
              ₦{owed.toLocaleString("en-NG")}
            </p>
          </section>
          {owed > 0 ? (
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
              This customer has no outstanding money debt. Empty-container obligations and refundable deposits are tracked separately.
            </p>
          )}
        </>
      )}
      {priorEntry?.data && <section aria-label="Opening balance" className="rounded-2xl border border-[var(--rule)] p-4 text-sm">
        <h2 className="font-extrabold">Old balance recorded</h2>
        <p>{formatNaira(priorEntry.data.amount)} · {formatBusinessDate(priorEntry.data.business_date)}</p>
      </section>}
      {priorEntry && !priorEntry.error && !priorEntry.data && !balanceResult?.data && !saleIds.length &&
        <BroughtForwardForm businessId={businessId} customerId={customerId} requestId={randomUUID()} today={lagosBusinessDate()}/>}
      {!!history?.data?.length && <section aria-label="Linked sales" className="space-y-2 rounded-2xl border border-[var(--rule)] p-4">
        <h2 className="font-extrabold">Recent linked sales</h2>
        <ul className="divide-y divide-[var(--rule)]">
          {history.data.map(sale => <li key={sale.id}>
            <Link className="depot-flow-control flex min-h-12 w-full flex-wrap items-center justify-between gap-2"
              href={`/businesses/${businessId}/sales/${sale.id}/receipt`}>
              <span>{sale.business_date ? formatBusinessDate(sale.business_date) : "Sale"} · {sale.receipt_number}</span>
              <strong>{sale.receipt_status === "voided" ? "Voided" : formatNaira(sale.total_amount)}</strong>
            </Link>
          </li>)}
        </ul>
      </section>}
    </section>
  );
}
