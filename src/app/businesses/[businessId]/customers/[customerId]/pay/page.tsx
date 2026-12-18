import { customerMoneyPosition } from "@/domain/customer-money-position";
import { readCustomerMoneySnapshot } from "@/domain/customer-money-read";
import { ChangeStatusForm } from "./change-status-form";
import { CustomerAccountPage } from "@/components/customer-account-page";
import { customerEmptiesRpc } from "@/lib/depot/customer-empties-access";
import { Suspense } from "react";
import { DepotCustomerEmptiesOwed } from "@/components/depot-customer-empties-owed";
import { CustomerAccountActivity, CustomerAccountBalances, CustomerActivityRow, CustomerReturnActions } from "@/components/customer-account-ui";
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
  searchParams,
}: {
  params: Promise<{ businessId: string; customerId: string }>;
  searchParams: Promise<{ updated?: string; open?: string }>;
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

  const [paymentAccess, customerResult, openingAccess] = await Promise.all([
    supabase.rpc("can_record_business_customer_payment", { p_business_id: businessId }),
    supabase.from("customers").select("id,business_id,name,phone,business_name,address,archived_at")
      .eq("id", customerId).eq("business_id", businessId).maybeSingle(),
    supabase.rpc("can_view_pilot_brought_forward", { p_business_id: businessId }),
  ]);
  if (customerResult.error || !customerResult.data ||
      customerResult.data.business_id !== businessId) notFound();
  // Show the profile regardless; keep reading money and recording payments gated.
  const paymentAvailable = !paymentAccess.error && paymentAccess.data === true;

  const limit = 10;
  const saleColumns = "id,receipt_number,business_date,created_at,total_amount,paid_amount,receipt_status";
  const [direct, linked, payments, returns, actualReturnAccess, priorEntry, balanceResult] = await Promise.all([
    supabase.from("sales").select(saleColumns).eq("business_id", businessId).eq("customer_id", customerId)
      .order("business_date", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).order("id").limit(limit),
    supabase.from("walk_in_sale_customers").select("sale_id").eq("business_id", businessId).eq("customer_id", customerId)
      .limit(1),
    supabase.from("customer_payments").select("id,receipt_number,business_date,created_at,amount,receipt_status")
      .eq("business_id", businessId).eq("customer_id", customerId)
      .order("business_date", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).order("id").limit(limit),
    supabase.rpc("can_view_customer_deposit_returns", { p_business_id: businessId }),
    customerEmptiesRpc(supabase)("can_record_customer_empty_intake",{p_business_id:businessId}),
    openingAccess.data === true && !openingAccess.error ? supabase
      .from("customer_opening_balances").select("amount,business_date")
      .eq("business_id", businessId).eq("customer_id", customerId).maybeSingle() : null,
    paymentAvailable ? supabase.from("money_owed")
      .select("amount,business_id,customer_id").eq("business_id", businessId).eq("customer_id", customerId).maybeSingle() : null,
  ]);
  const hasLinkedSale = Boolean(linked.data?.length);
  // The link date is not the business date. Join at the sales query so the
  // same order as direct sales is applied before the database limits results.
  const attached = hasLinkedSale ? await supabase.from("sales")
    .select(`${saleColumns},walk_in_sale_customers!walk_in_sale_customers_business_id_sale_id_fkey!inner(customer_id)`)
    .eq("business_id", businessId).is("customer_id", null)
    .eq("walk_in_sale_customers.customer_id", customerId)
    .order("business_date", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false }).order("id").limit(limit) : null;
  const historyIncomplete = Boolean(direct.error || linked.error || attached?.error || payments.error ||
    (hasLinkedSale && !attached?.data?.length));
  const sales = new Map([...(direct.data ?? []), ...(attached?.data ?? [])].map(sale => [sale.id, sale]));
  const orderActivity = (a: { date: string | null; createdAt: string | null; id: string },
    b: { date: string | null; createdAt: string | null; id: string }) => (b.date ?? "").localeCompare(a.date ?? "") ||
      (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || a.id.localeCompare(b.id);
  const recent = [
    ...Array.from(sales.values(), sale => ({
      id: sale.id, title: "Sale", amount: sale.total_amount, date: sale.business_date, createdAt: sale.created_at,
      reference: sale.receipt_number, voided: sale.receipt_status === "voided",
      href: `/businesses/${businessId}/sales/${sale.id}/receipt`,
    })),
    ...(payments.data ?? []).map(payment => ({
      id: payment.id, title: "Debt payment", amount: payment.amount, date: payment.business_date, createdAt: payment.created_at,
      reference: payment.receipt_number, voided: payment.receipt_status === "voided", href: null,
    })),
  ].sort(orderActivity).slice(0, limit);
  const activity = priorEntry?.data ? [...recent, {
    id: "opening-balance", title: "Opening balance", amount: priorEntry.data.amount,
    date: priorEntry.data.business_date, createdAt: null, reference: null, voided: false, href: null,
  }].sort(orderActivity) : recent;
  const balanceFailed = Boolean(balanceResult?.error || (balanceResult?.data &&
    (balanceResult.data.business_id !== businessId || balanceResult.data.customer_id !== customerId)));
  const owed = balanceFailed ? null : balanceResult?.data?.amount ?? null;
  const canReturnEmpties = actualReturnAccess.data === true && !actualReturnAccess.error;
  const moneyChanges = [
    ...(direct.data ?? []).flatMap(sale => {
      const amount = sale.total_amount - sale.paid_amount;
      return sale.receipt_status === "valid" && amount > 0 ? [{
        id: sale.id, amount, label: "Left unpaid at sale", date: sale.business_date,
        createdAt: sale.created_at, reference: sale.receipt_number,
        href: `/businesses/${businessId}/sales/${sale.id}/receipt`,
      }] : [];
    }),
    ...(payments.data ?? []).filter(payment => payment.receipt_status === "valid").map(payment => ({
      id: payment.id, amount: -payment.amount, label: "Debt payment", date: payment.business_date,
      createdAt: payment.created_at, reference: payment.receipt_number, href: null,
    })),
  ].sort(orderActivity).slice(0, 5);
  const moneyHistoryMissing = Boolean(direct.error || payments.error || openingAccess.error || priorEntry?.error);
  const canReturnDeposits = returns.data === true && !returns.error;
  const showPayment = paymentAvailable && owed !== null && owed > 0;
  const accountPath = `/businesses/${businessId}/customers/${customerId}`;
  const returnPath = `${accountPath}/returns`;
  const { updated, open } = await searchParams;
  const openPayment = open === "payment";
  const returnLinks = <CustomerReturnActions returnPath={returnPath} canReturnEmpties={canReturnEmpties}
    canReturnDeposits={canReturnDeposits} alignEnd={showPayment}/>;
  const moneyDetails = (
    paymentAvailable && !balanceFailed ? ((priorEntry?.data || moneyChanges.length > 0 || moneyHistoryMissing || (owed ?? 0) > 0) ? <>
            <p className="text-[var(--review-muted)]">Recent changes, not a full statement.</p>
            {priorEntry?.data && <p className="flex flex-wrap justify-between gap-2">
              <span>Opening balance · {formatBusinessDate(priorEntry.data.business_date)}</span>
              <strong className="tabular-nums">{formatNaira(priorEntry.data.amount)}</strong>
            </p>}
            {moneyChanges.length > 0 && <ul className="divide-y divide-[var(--rule)]">
              {moneyChanges.map(change => <li key={`${change.label}:${change.id}`} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2">
                <span className="min-w-0 wrap-break-word">
                  {change.label}{change.reference && <> · {change.href ?
                    <Link className="underline underline-offset-2" href={change.href}>{change.reference}</Link> : change.reference}</>}
                  {change.date && <span className="block text-xs text-[var(--review-muted)]">{formatBusinessDate(change.date)}</span>}
                </span>
                <strong className="tabular-nums">{change.amount < 0 ? "−" : "+"}{formatNaira(Math.abs(change.amount))}</strong>
              </li>)}
            </ul>}
            {moneyHistoryMissing ? <p role="status">Some balance history couldn’t load.</p> :
              !priorEntry?.data && !moneyChanges.length && <p>No balance changes found in recent activity.</p>}
          </> : null) : (
      <p>{paymentAccess.error || balanceFailed ? "The balance couldn’t load. Refresh to try again." : "Money balances aren’t available for this depot yet."}</p>
    )
  );
  const changeRead = paymentAvailable ? await supabase.rpc("read_business_customer_money_position", {
    p_business_id: businessId, p_customer_id: customerId,
  }) : null;
  // Older schemas continue showing the existing debt, rather than inventing zero change.
  const changeFeature = Boolean(changeRead && changeRead.error?.code !== "PGRST202" && changeRead.error?.code !== "42883");
  const change = changeRead && !changeRead.error ? readCustomerMoneySnapshot(changeRead.data) : null;
  const position = changeFeature ? customerMoneyPosition(change?.customerOwes ?? null,change?.depotOwes ?? null) : undefined;
  const customerArchived = Boolean(customerResult.data.archived_at);
  const balanceDetail = changeFeature ? <>
    {change && <>
      <p><strong>They owe us:</strong> {formatNaira(change.customerOwes)}</p>
      <p><strong>We owe them:</strong> {change.depotOwes === null ? "Check earlier change records" : formatNaira(change.depotOwes)}</p>
      <p className="text-[var(--review-muted)]">This comparison doesn’t cancel either balance. Deposits and empties are separate.</p>
      {change.reviewCount > 0 && <p role="status">Confirm earlier change before this account can show a net balance.</p>}
      {change.receipts.length > 0 && <ul className="divide-y divide-[var(--rule)]">
        {change.receipts.map(receipt => <li key={receipt.sale_id} className="space-y-2 py-2">
          <p><Link className="underline underline-offset-2" href={`/businesses/${businessId}/sales/${receipt.sale_id}/receipt`}>
            {receipt.receipt_number ?? "Sale receipt"}</Link> · {formatNaira(receipt.amount)}
            {receipt.business_date && <> · {formatBusinessDate(receipt.business_date)}</>}</p>
          {!customerArchived && <>
            {receipt.status === "review" && <ChangeStatusForm businessId={businessId} customerId={customerId}
              saleId={receipt.sale_id} requestId={randomUUID()} kind="opened" label="Mark still owed"
              confirmation="We haven’t paid this change back."/>}
            <ChangeStatusForm businessId={businessId} customerId={customerId} saleId={receipt.sale_id}
              requestId={randomUUID()} kind="paid" label="Mark change paid"
              confirmation="We already gave the full change back. This only records it."/>
          </>}
        </li>)}
      </ul>}
      {change.openCount + change.reviewCount > change.receipts.length && <p>Showing the first {change.receipts.length}. Refresh after recording these to see more.</p>}
    </>}
    {!change && <p role="status">The two-way balance couldn’t load. Refresh to try again.</p>}
    {moneyDetails}
  </> : moneyDetails;
  const moneyUnavailable = !paymentAvailable || balanceFailed;
  return <CustomerAccountPage
    customer={{ name: customerResult.data.name, phone: customerResult.data.phone,
      subtitle: customerResult.data.business_name, address: customerResult.data.address, archived: Boolean(customerResult.data.archived_at) }}
    listHref={`/businesses/${businessId}/customers`} manageHref={`${accountPath}/edit`}
    notice={updated === "1" && <p role="status" className="text-sm font-semibold text-emerald-800">Customer details saved.</p>}
    summary={<Suspense fallback={<CustomerAccountBalances money={owed} moneyUnavailable={moneyUnavailable} moneyPosition={position}/>}>
      <DepotCustomerEmptiesOwed businessId={businessId} customerId={customerId} account includeHistory={canReturnEmpties}
        overview={{money: owed, moneyUnavailable, moneyPosition:position, moneyDetails:balanceDetail}}/>
    </Suspense>}
    actions={!customerResult.data.archived_at && <>
      {!showPayment && (canReturnEmpties || canReturnDeposits) && <div className="relative flex flex-wrap gap-2" role="group" aria-label="Customer actions">{returnLinks}</div>}
      {openPayment && !showPayment && <p id="record-customer-payment" className="scroll-mt-4 text-sm" role="status">
        {moneyUnavailable ? "Can’t verify the balance right now. No payment was recorded." : "This customer has no outstanding payment to record."}
      </p>}
      {showPayment && <BusinessCustomerPaymentForm
        businessId={businessId} customerId={customerId} requestId={randomUUID()}
        businessDate={lagosBusinessDate()} outstanding={owed} returnLinks={returnLinks} initiallyOpen={openPayment}
      />}
      {priorEntry && !priorEntry.error && !priorEntry.data && !balanceFailed && !balanceResult?.data &&
        !historyIncomplete && !activity.length && !hasLinkedSale &&
        <BroughtForwardForm businessId={businessId} customerId={customerId} requestId={randomUUID()} today={lagosBusinessDate()}/>}
    </>}
    history={<CustomerAccountActivity emptyTitle="No activity recorded yet."
        notice={historyIncomplete ? <p role="status" className="mb-2 text-sm text-amber-900">Some activity couldn’t load. Refresh to check again.</p> : undefined}>
        {activity.length ? activity.map(item =>
          <CustomerActivityRow key={`${item.title}:${item.id}`}
            compact kind={item.title === "Sale" ? "sale" : item.title === "Opening balance" ? "opening" : "payment"} label={item.title}
            title={item.reference ?? item.title} href={item.href}
            metadata={item.date ? formatBusinessDate(item.date) : null}
            amount={item.voided ? "Voided" : formatNaira(item.amount)}/>
        ) : null}
    </CustomerAccountActivity>}
  />;
}
