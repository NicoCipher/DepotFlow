import { looseRetailReceiptLabel, readLooseRetailReceipt, readOwnerLooseRetailItems } from "@/domain/loose-retail-receipt";
import { ReceiptUnavailable } from "./receipt-unavailable";
import { readDepotIssuedCrateCapability } from "@/lib/businesses/sales-availability";
import { readIssuedCrateOwnerReceipt } from "@/domain/depot-issued-crate-recovery";
import { bareCrateOwnerReceiptState } from "@/domain/depot-bare-crate-recovery";
import { parseCheckoutExtraEmptyReceipt, type CheckoutExtraEmptyReceiptLine } from "@/domain/checkout-extra-empties-draft";
import { randomUUID } from "node:crypto";
import { businessDateInLagos } from "@/domain/opening-business-date";
import { readSalePayments } from "@/lib/depot/sale-payments";
import { salePaymentStatus } from "@/domain/depot-sale-payments";
import { SalePaymentForm } from "./sale-payment-form";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/domain/ids";
import { formatSaleTicketNaira, saleTicketRoundingNote } from "@/domain/sale-ticket-money";
import { formatBusinessDate, formatStoredQuantity } from "@/domain/sales";
import { methodLabel, receiptUrl } from "@/lib/receipts";
import { AccountReceiptSummary } from "@/components/account-receipt-summary";
import { readCheckoutAccountReceipt } from "@/domain/account-receipt";
import { readMixedPreviousBalanceReceiptTenders } from "@/domain/mixed-previous-balance-receipt";
import { DepositReceiptSummary } from "@/components/deposit-receipt-summary";
import { depositAgreementReceiptTerms, readDepositReceiptPayment, readReceiptEmpties, receiptEmptyPieces } from "@/domain/deposit-receipt-payment";
import { sameSaleDepositAgreement } from "@/domain/sale-deposit-quote";
import { readDepositDrinkTenders, receiptItemsMatchTotal } from "@/domain/deposit-receipt-tenders";
import { ReceiptDrinksTable } from "@/components/receipt-drinks-table";
import { readReceiptRounding } from "@/domain/receipt-rounding";
import { ShareReceipt } from "@/components/share-receipt";

type ReceiptBusiness = { name: string; address: string; phone: string };

export default async function BusinessSaleReceiptPage({
  params,
}: {
  params: Promise<{ businessId: string; saleId: string }>;
}) {
  const { businessId, saleId } = await params;
  if (!isUuid(businessId) || !isUuid(saleId)) notFound();

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    const receiptPath = `/businesses/${businessId}/sales/${saleId}/receipt`;
    redirect(`/sign-in?next=${encodeURIComponent(receiptPath)}`);
  }

  const { data: businesses, error: listError } = await supabase.rpc("list_my_businesses_for_setup");
  if (listError) return <ReceiptUnavailable />;
  if (!businesses?.some((b) =>
    b.business_id === businessId && b.business_status === "active" && b.member_kind === "owner")) {
    notFound();
  }

  const { data: sale, error: saleError } = await supabase.from("sales")
    .select("id,business_id,customer_id,request_id,total_amount,paid_amount,business_date,created_at,payment_method,receipt_number,verification_token,receipt_status,receipt_business,receipt_customer_name")
    .eq("business_id", businessId)
    .eq("id", saleId)
    .maybeSingle();
  if (saleError) throw new Error("Could not load this depot's receipt.");
  if (!sale || sale.business_id !== businessId || !sale.receipt_number || !sale.verification_token) notFound();

  const { data: items, error: itemsError } = await supabase.from("sale_items")
    .select("id,product_name,total_bottles,bottles_per_crate,whole_crates,line_total")
    .eq("business_id", businessId)
    .eq("sale_id", saleId)
    .order("id");
  if (itemsError || !items) throw new Error("Could not load the saved sale details.");

  const snapshot=sale.request_id
    ? await supabase.rpc("check_business_deposit_sale_request",{
      p_business_id:businessId,p_request_id:sale.request_id,p_close:false,
    }) : null;
  const detail=snapshot?.data;
  const knownOldSchema=Boolean(snapshot?.error && ["PGRST202","42883"].includes(snapshot.error.code));
  const hasSnapshot=Boolean(detail && typeof detail==="object" && !Array.isArray(detail) && detail.status==="saved" && detail.saleId===sale.id);
  if (sale.request_id && !knownOldSchema && !hasSnapshot)
    throw new Error("Could not check the saved receipt totals. Try again.");
  const savedDeposit=hasSnapshot && detail && typeof detail==="object" && !Array.isArray(detail) ? detail.deposit : null;
  const accountValue=hasSnapshot && detail && typeof detail==="object" && !Array.isArray(detail) ? detail.account : null;
  const account=readCheckoutAccountReceipt(accountValue,sale.total_amount,sale.paid_amount);
  if (accountValue!=null&&!account) throw new Error("Could not verify the saved previous balance.");
  const receiptRequestId = sale.receipt_status === "valid" ? sale.request_id : null;
  const readIssuedFacts = async (requestId: string) => {
    if (!(await readDepotIssuedCrateCapability(supabase,businessId)).canReadReceipt) return null;
    const args={p_business_id:businessId,p_request_id:requestId};
    try {
      const {data,error}=await supabase.rpc("owner_read_issued_crate_checkout_receipt",args);
      return readIssuedCrateOwnerReceipt(error ? null : data,sale.id,sale.paid_amount);
    } catch {
      return null;
    }
  };
  const readExtraEmptiesFacts = async (): Promise<
    | { kind: "verified"; lines: CheckoutExtraEmptyReceiptLine[]; crateNames: Map<string, string> }
    | { kind: "unavailable" }
    | null
  > => {
    try {
      const { data, error } = await supabase.rpc("owner_read_checkout_extra_empties_receipt", {
        p_business_id: businessId,
        p_sale_id: sale.id,
      });
      if (error && ["PGRST202", "42883"].includes(error.code)) return null;
      if (error) return { kind: "unavailable" };
      if (data === null) return null;
      if (typeof data !== "object" || Array.isArray(data)) return { kind: "unavailable" };
      const record = data as Record<string, unknown>;
      if (record.saleId !== sale.id) return { kind: "unavailable" };
      const lines = parseCheckoutExtraEmptyReceipt(record.extraEmptyDisposition);
      if (!lines) return { kind: "unavailable" };
      const crateIds = lines.filter(row => row.kind === "crate").map(row => row.type);
      const crateNames = new Map<string, string>();
      if (crateIds.length > 0) {
        const { data: crateRows } = await supabase.from("crate_types")
          .select("id,name")
          .eq("business_id", businessId)
          .in("id", crateIds);
        for (const crate of crateRows ?? []) {
          crateNames.set(crate.id.toLowerCase(), crate.name);
        }
      }
      return { kind: "verified", lines, crateNames };
    } catch {
      return { kind: "unavailable" };
    }
  };
  const [issuedFacts,bareFacts,extraEmptiesFacts] = receiptRequestId ? await Promise.all([
    readIssuedFacts(receiptRequestId),
    (async()=>{
      try {
        const {data,error}=await supabase.rpc("owner_check_checkout_split_with_bare_crates",{
          p_business_id:businessId,p_request_id:receiptRequestId,
        });
        if (error && ["PGRST202","42883"].includes(error.code)) return null;
        return bareCrateOwnerReceiptState(error?null:data,sale.id,sale.paid_amount,sale.payment_method);
      } catch { return {kind:"unavailable"} as const; }
    })(),
    readExtraEmptiesFacts(),
  ]) : [null,null,null];
  const deposit=readDepositReceiptPayment({
    total:sale.total_amount,paid:sale.paid_amount,balance:sale.total_amount-sale.paid_amount,deposit:savedDeposit,priorBalancePaid:account?.paidOld,
  });
  if (savedDeposit!=null && !deposit) throw new Error("Could not read the saved deposit.");
  const mixed=sale.payment_method==="mixed";
  const privateAmounts=items.map(item=>item.line_total);
  const legacyAmountsMatch=receiptItemsMatchTotal(privateAmounts,sale.total_amount);
  const rawOwnerProof=hasSnapshot && detail && typeof detail==="object" && !Array.isArray(detail) ? detail.looseRetailItems : undefined;
  const ownerProof=readOwnerLooseRetailItems(rawOwnerProof);
  const verification=deposit||mixed||account||!legacyAmountsMatch||ownerProof.length>0 ? await supabase.rpc("verify_receipt",{p_token:sale.verification_token}) : null;
  const verified=verification?.data;
  const verifiedItems=verified && typeof verified==="object" && !Array.isArray(verified) && Array.isArray(verified.items) ? verified.items : [];
  if(ownerProof.length && (verification?.error || verifiedItems.length!==items.length)) throw new Error("Could not verify the saved loose-bottle pricing.");
  const receiptItems=items.map((item,index)=>{
    const publicItem=verifiedItems[index];
    const fact=publicItem && typeof publicItem==="object" && !Array.isArray(publicItem) ? publicItem : null;
    const owner=ownerProof.find(row=>row.itemId===item.id);
    const looseRetailPricing=owner?.looseRetailPricing;
    if(owner && (fact?.name!==item.product_name || fact?.total_bottles!==item.total_bottles || fact?.whole_crates!==item.whole_crates || fact?.bottles_per_crate!==item.bottles_per_crate || fact?.amount!==item.line_total ||
      JSON.stringify(readLooseRetailReceipt(fact?.looseRetailPricing,{...item,amount:item.line_total}))!==JSON.stringify(readLooseRetailReceipt(looseRetailPricing,{...item,amount:item.line_total})))) throw new Error("Could not verify the saved loose-bottle pricing.");
    if(!owner && fact?.looseRetailPricing!==undefined) throw new Error("Could not verify the saved loose-bottle pricing.");
    return {...item,name:item.product_name,amount:item.line_total,looseRetailPricing};
  });
  if(ownerProof.some(row=>!items.some(item=>item.id===row.itemId))) throw new Error("Could not verify the saved loose-bottle pricing.");
  const publicAccount=verified&&typeof verified==="object"&&!Array.isArray(verified)
    ? readCheckoutAccountReceipt(verified.account,verified.total,verified.amount):null;
  const publicDeposit=verified && typeof verified==="object" && !Array.isArray(verified)
    ? readDepositReceiptPayment({total:verified.total,paid:verified.amount,balance:verified.balance,deposit:verified.refundable_deposit,priorBalancePaid:publicAccount?.paidOld}) : null;
  const publicMixedOld=publicAccount?.oldDebtMethod==="mixed" && verified &&
      typeof verified==="object"&&!Array.isArray(verified)
    ? readMixedPreviousBalanceReceiptTenders(verified.tenders,publicAccount,sale.payment_method) : null;
  if (account?.oldDebtMethod==="mixed" && (!publicMixedOld ||
      !verified || typeof verified!=="object" || Array.isArray(verified) ||
      verified.kind!=="sale" || verified.number!==sale.receipt_number ||
      verified.method!==sale.payment_method || verified.status!==sale.receipt_status ||
      JSON.stringify(publicAccount)!==JSON.stringify(account) || verification?.error))
    throw new Error("Could not verify the saved previous-balance payment methods.");
  const shareTenders=mixed&&verified&&typeof verified==="object"&&!Array.isArray(verified)
    ? publicMixedOld?.drinks ?? readDepositDrinkTenders(verified.tenders,sale.paid_amount) : null;
  const publicItems=verified&&typeof verified==="object"&&!Array.isArray(verified)&&Array.isArray(verified.items)
    ? verified.items.map(item=>item&&typeof item==="object"&&!Array.isArray(item)?item.amount:null) : null;
  const proof=verified&&typeof verified==="object"&&!Array.isArray(verified)?verified.pricing:null;
  const rounding=readReceiptRounding(proof,privateAmounts,sale.total_amount);
  const publicRounding=publicItems?readReceiptRounding(proof,publicItems,sale.total_amount):null;
  const matchingAmounts=proof!=null ? Boolean(rounding && publicRounding)
    : legacyAmountsMatch && Boolean(publicItems && receiptItemsMatchTotal(publicItems,sale.total_amount));
  if (proof!=null && !(rounding && publicRounding))
    throw new Error("Could not verify the saved sale rounding.");
  const shareAllowed=(!deposit && !mixed && !account && legacyAmountsMatch && proof==null) || Boolean(verified && typeof verified==="object" && !Array.isArray(verified) &&
    !verification?.error && verified.kind==="sale" && verified.number===sale.receipt_number &&
    verified.status===sale.receipt_status && verified.method===sale.payment_method &&
    (account?JSON.stringify(account)===JSON.stringify(publicAccount):verified.account==null) &&
    verified.total===sale.total_amount && verified.amount===sale.paid_amount && verified.balance===sale.total_amount-sale.paid_amount &&
    (!mixed||shareTenders) &&
    matchingAmounts &&
    (deposit ? publicDeposit?.deposit.amount===deposit.deposit.amount && publicDeposit.deposit.method===deposit.deposit.method &&
      sameSaleDepositAgreement(publicDeposit.deposit.agreement,deposit.deposit.agreement)
      : verified.refundable_deposit==null));

  const empties=shareAllowed&&verified&&typeof verified==="object"&&!Array.isArray(verified)
    ? readReceiptEmpties(verified.refundable_deposit) : [];
  const details=empties.map(row=>`${receiptEmptyPieces(row)} · ${row.drink}`);
  const business = sale.receipt_business as ReceiptBusiness | null;
  if (!business?.name) throw new Error("The saved depot receipt details are incomplete.");
  const url = receiptUrl(sale.verification_token);
  const qr = await QRCode.toDataURL(url, { width: 224, margin: 1, errorCorrectionLevel: "M" });
  const unpaid = sale.total_amount > sale.paid_amount;
  const collected = sale.paid_amount;
  const voided = sale.receipt_status === "voided";
  const walkIn = sale.customer_id === null && sale.receipt_customer_name === "Walk-in customer" &&
    sale.receipt_status === "valid" && sale.total_amount > 0 && sale.total_amount === sale.paid_amount;
  const linked = walkIn ? await supabase.from("walk_in_sale_customers").select("customer_id")
    .eq("business_id", businessId).eq("sale_id", saleId).maybeSingle() : null;
  const linkedCustomer = linked?.data ? await supabase.from("customers").select("name")
    .eq("business_id", businessId).eq("id", linked.data.customer_id).is("archived_at", null).maybeSingle() : null;
  const showWholeNairaNote = items.some(item => !Number.isInteger(item.line_total)) ||
    (rounding != null && !Number.isInteger(rounding.adjustmentKobo / 100));
  const adjustment = rounding?.adjustmentKobo ? formatSaleTicketNaira(rounding.adjustmentKobo / 100) : null;
  const date = formatBusinessDate(sale.business_date ?? sale.created_at.slice(0, 10));
  const receiptHasCustomer = !voided && sale.receipt_status === "valid" && sale.customer_id !== null && unpaid;
  const [allocations, access] = receiptHasCustomer ? await Promise.all([
    readSalePayments(supabase, businessId, [saleId], null, saleId),
    supabase.rpc("can_record_business_customer_payment", { p_business_id: businessId }),
  ]) : [null, null];
  const later = allocations?.data?.paidLater[saleId] ?? 0;
  const settled = salePaymentStatus(sale.total_amount, collected, later);
  const paymentStatus = voided ? "Voided"
    : later > 0 ? settled.remaining === 0 ? "Paid in full" : "Partly paid"
    : account ? account.cd > 0 ? "Customer balance outstanding" : "Paid in full"
    : collected === 0 ? "Payment pending" : unpaid ? "Partly paid" : "Paid in full";

  return (
    <div className="mx-auto w-full max-w-2xl space-y-5 pb-8">
      <nav aria-label="Receipt navigation" className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          <Link href={`/businesses/${businessId}/records`} className="depot-flow-control">← Records</Link>
          <Link href={`/businesses/${businessId}/sales`} className="depot-flow-control">Back to sales</Link>
        </div>
      </nav>
      <header className="overflow-hidden rounded-3xl bg-emerald-950 px-5 py-6 text-white sm:px-7 sm:py-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-bold text-emerald-50">{business.name}</p>
          <p className="text-xs text-emerald-100">{sale.receipt_number}</p>
        </div>
        <h1 className="mt-4 text-2xl font-extrabold text-white">{voided ? "Receipt voided" : "Sale receipt"}</h1>
        <p className="mt-2 break-words text-sm font-semibold text-emerald-50">{sale.receipt_customer_name}</p>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/20 pt-4 text-xs text-emerald-100">
          <span>{date}</span>
          <span className="rounded-full bg-white/15 px-3 py-1 font-bold text-white">{paymentStatus}</span>
        </div>
      </header>
      {voided && <p role="status" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-950">This receipt was voided. Do not treat it as a valid payment.</p>}
      {linked?.data && <section className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--rule)] p-4 text-sm" aria-label="Linked customer">
        <strong>{linkedCustomer?.data?.name ? `Linked to ${linkedCustomer.data.name}` : "Customer linked"}</strong>
        {linkedCustomer?.data && <Link className="depot-flow-control" href={`/businesses/${businessId}/customers/${linked.data.customer_id}/pay`}>View customer</Link>}
      </section>}
      {linked && !linked.error && !linked.data && <Link className="secondary inline-flex min-h-12 items-center" href={`/businesses/${businessId}/sales/${saleId}/receipt/customer`}>Add customer</Link>}
      <ReceiptDrinksTable formatAmount={formatSaleTicketNaira} items={receiptItems} />
      {adjustment && <dl className="flex justify-between gap-3 px-4 text-sm">
        <dt>Rounding</dt><dd className="font-semibold tabular-nums">+{adjustment}</dd>
      </dl>}
      {showWholeNairaNote && <p className="px-4 text-xs text-[var(--review-muted)]">{saleTicketRoundingNote}</p>}
      {!account && <section aria-label="Sale totals" className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] px-4 py-3 sm:px-5">
        <h2 className="text-sm font-extrabold">Sale totals</h2>
        <dl className="mt-2 divide-y divide-[var(--rule)] text-sm">
          {[
            ["Sale total", formatSaleTicketNaira(sale.total_amount)],
            [deposit ? "Paid for drinks" : "Amount paid", formatSaleTicketNaira(collected)],
            ["Unpaid on this sale", formatSaleTicketNaira(sale.total_amount - collected)],
            ...(collected > 0 && !mixed && !deposit ? [["Paid by", methodLabel(sale.payment_method)]] : []),
          ].map(([label, value]) => <div key={label} className="flex justify-between gap-3 py-2">
            <dt>{label}</dt><dd className="text-right font-bold tabular-nums">{value}</dd>
          </div>)}
        </dl>
      </section>}
      {shareAllowed && shareTenders && <section aria-label="Verified payment methods" className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] px-4 py-3 sm:px-5">
        <h2 className="text-sm font-extrabold">How drinks were paid</h2>
        <dl className="mt-1.5 divide-y divide-[var(--rule)] text-sm">
          {shareTenders.map(tender => <div key={tender.method} className="flex justify-between gap-3 py-1.5">
            <dt>{methodLabel(tender.method)}</dt><dd className="font-bold tabular-nums">{formatSaleTicketNaira(tender.amount)}</dd>
          </div>)}
        </dl>
      </section>}
      {deposit && <DepositReceiptSummary formatAmount={formatSaleTicketNaira} payment={deposit} voided={sale.receipt_status==="voided"} empties={empties} />}
      {bareFacts?.kind==="verified" && <section aria-label="Saved extra empty crates" className="rounded-2xl border border-[var(--rule)] p-4 text-sm">
        <h2 className="font-bold">Extra empty crates taken</h2>
        <ul className="mt-2 space-y-1">
          {bareFacts.rows.map(row=><li key={row.crateTypeId}>{row.quantity} × {row.family} · {row.pocketCount} pockets</li>)}
        </ul>
      </section>}
      {bareFacts?.kind==="unavailable" && <p role="status" className="text-sm">Could not verify extra empty crate details. Check the original sale before relying on this receipt.</p>}
      {extraEmptiesFacts?.kind==="verified" && <section aria-label="Extra empties returned" className="rounded-2xl border border-[var(--rule)] p-4 text-sm">
        <h2 className="font-bold">Extra empties returned</h2>
        <ul className="mt-2 space-y-1.5">
          {extraEmptiesFacts.lines.map((row, index) => {
            const label = row.kind === "crate" ? (extraEmptiesFacts.crateNames.get(row.type) ?? row.type) : row.type;
            const unit = row.kind === "crate"
              ? (row.quantity === 1 ? "empty crate" : "empty crates")
              : (row.quantity === 1 ? "empty bottle" : "empty bottles");
            const detail = row.disposition === "older_debt"
              ? `applied to earlier debt (was ${row.previousOwed} owed, ${row.remainingBeforeSale} left before today’s sale)`
              : row.disposition === "unallocated"
              ? "kept separately (not added to stock)"
              : "held separately (not added to stock)";
            return <li key={`${row.kind}-${row.type}-${row.disposition}-${index}`}>{row.quantity} {label} {unit} → {detail}</li>;
          })}
        </ul>
        <p className="mt-2 text-xs text-[var(--review-muted)]">Held or kept empties are tracked separately from available stock.</p>
      </section>}
      {extraEmptiesFacts?.kind==="unavailable" && <p role="status" className="text-sm">Could not verify extra empty return details. Check the original sale before relying on this receipt.</p>}
      {issuedFacts?.kind === "verified" && <section aria-label="Crate and change at checkout" className="rounded-2xl border border-[var(--rule)] p-4 text-sm">
        <h2 className="font-extrabold">Crate and change at checkout</h2>
        <dl className="mt-2 space-y-2">
          <div className="flex justify-between gap-3"><dt>Change still owed at checkout</dt><dd className="font-bold">{formatSaleTicketNaira(issuedFacts.changeOwed)}</dd></div>
          <div className="flex justify-between gap-3"><dt>Empty crate taken</dt><dd className="font-bold">1 × {issuedFacts.pocketCount}-pocket</dd></div>
        </dl>
      </section>}
      {issuedFacts?.kind === "unavailable" && <p role="status" className="text-sm">Could not verify the crate and change details.</p>}
      {account&&<AccountReceiptSummary formatAmount={formatSaleTicketNaira} account={account} voided={sale.receipt_status==="voided"} />}
      {allocations?.failed && <p role="status" className="text-sm">Later payments couldn’t load. The original checkout is shown.</p>}
      {later > 0 && <section aria-label="Payment after checkout" className="rounded-2xl border border-[var(--rule)] px-4 py-3 text-sm">
        <h2 className="font-extrabold">Payment after checkout</h2>
        <dl className="mt-2 space-y-2">
          <div className="flex justify-between gap-3"><dt>Paid later</dt><dd className="font-bold">{formatSaleTicketNaira(later)}</dd></div>
          <div className="flex justify-between gap-3"><dt>Still due on this sale</dt><dd className="font-bold">{formatSaleTicketNaira(settled.remaining)}</dd></div>
        </dl>
        <p className="mt-2 text-[var(--review-muted)]">The shared receipt still shows what was paid at checkout.</p>
      </section>}
      {allocations?.data && access?.data === true && !access.error && settled.remaining >= 1 && sale.business_date &&
        <SalePaymentForm depot={businessId} sale={saleId} request={randomUUID()} saleDay={sale.business_date}
          today={businessDateInLagos()} remaining={settled.remaining} offers={allocations.data.offers} />}
      {!shareAllowed && <p role="status" className="rounded-xl border border-[var(--rule)] p-4 text-sm">Sharing is unavailable until the payment can be verified on the customer’s copy.</p>}
      {shareAllowed && <section aria-label="Receipt sharing" className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-3 sm:p-4"><ShareReceipt
        url={url}
        number={sale.receipt_number}
        qrDataUrl={qr}
        receipt={{
          businessName: business.name,
          businessAddress: business.address ?? "",
          businessPhone: business.phone ?? "",
          title: "Sale Receipt",
          customer: sale.receipt_customer_name,
          date,
          method: methodLabel(sale.payment_method),
          tenders: shareTenders?.map(tender=>({method:methodLabel(tender.method),amount:formatSaleTicketNaira(tender.amount)}))??[],
          amount: formatSaleTicketNaira(collected),
          ...(deposit?{deposit:{amount:formatSaleTicketNaira(deposit.deposit.amount),method:methodLabel(deposit.deposit.method),
            totalReceived:formatSaleTicketNaira(deposit.totalReceived),empties:details,agreement:depositAgreementReceiptTerms(deposit.deposit.agreement)}}:{}),
          ...(account?{account:{bd:formatSaleTicketNaira(account.bd),saleTotal:formatSaleTicketNaira(account.saleTotal),
            collected:formatSaleTicketNaira(account.collected),cd:formatSaleTicketNaira(account.cd),priorPaid:formatSaleTicketNaira(account.paidOld),
            priorMethod:methodLabel(account.oldDebtMethod ?? "not_recorded"),
            ...(publicMixedOld?{priorTenders:publicMixedOld.oldDebt.map(t=>({method:methodLabel(t.method),amount:formatSaleTicketNaira(t.amount)}))}:{})}}:{}),
          total: formatSaleTicketNaira(sale.total_amount),
          ...(adjustment ? { rounding: adjustment } : {}),
          ...(showWholeNairaNote ? { wholeNairaNote: saleTicketRoundingNote } : {}),
          balanceLabel: "Balance on this sale",
          balance: formatSaleTicketNaira(sale.total_amount - sale.paid_amount),
          status: sale.receipt_status === "voided" ? "voided" : (account?.collected ?? collected) === 0 && !deposit ? "unpaid" : (account ? account.cd>0 : unpaid) ? "partial" : "paid",
          items: receiptItems.map((item) => ({
            name: [item.product_name,looseRetailReceiptLabel(item.looseRetailPricing,item,formatSaleTicketNaira)].filter(Boolean).join(" · "),
            quantity: formatStoredQuantity(item, { compact: true }),
            amount: formatSaleTicketNaira(item.line_total),
          })),
        }}
      /></section>}
    </div>
  );
}
