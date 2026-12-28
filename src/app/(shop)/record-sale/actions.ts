"use server";

import { checkoutPricingIssue } from "@/domain/sale-pricing-choice";
import { validSaleReviewCustomerId } from "@/domain/sale-review-customer";
import { allocateSplitTender } from "@/domain/sale-tenders";
import { allocateMultiTender } from "@/domain/multi-tenders";
import { readAccountReceipt } from "@/domain/account-receipt";
import { currentProductImage } from "@/domain/product-images";

import { ownerSession, requireOwner } from "@/lib/auth/owner";
import {
  inactiveSaleCustomerMessage,
  priceQuantity,
  type SaleCatalog,
  type SaleCustomer,
  type SaleProduct,
  type SaleDraft,
} from "@/domain/sale-builder";
import { actualSaleEmpties, matchSaleEmpties, assertSaleEmptiesResolved, hasConfirmedAllReturned } from "@/domain/sale-empties";
import {
  isSaleSessionExpired,
  safeCaughtSaleErrorMessage,
  safeDatabaseSaleErrorMessage,
  saleNetworkMessage,
  saleSaveUncertainMessage,
  saleSessionExpiredMessage,
  saleUnexpectedErrorMessage,
} from "@/domain/sale-errors";

type OwnerClient = Awaited<ReturnType<typeof requireOwner>>;

async function loadCatalog(supabase: OwnerClient): Promise<SaleCatalog> {
  async function products() {
    const rows: SaleProduct[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabase
        .from("products")
        .select(
          "id,name,size,image_url,bottles_per_crate,full_crate_price,half_crate_price,quarter_crate_price,bottle_price,bottles_returnable,bottle_type,crate_type_id,crate_type:crate_types!products_crate_type_id_fkey(name,is_legacy,pocket_count,empty_family),stock!stock_product_id_fkey(total_bottles),product_catalogue(image_path)",
        )
        .eq("is_active", true)
        .order("name")
        .order("id")
        .range(offset, offset + 999);
      if (error) throw new Error("Could not load drinks and stock.");
      rows.push(
        ...data.map(({ stock, product_catalogue, ...product }) => ({
          ...product,
          image_url: currentProductImage({ image_url: product.image_url, product_catalogue }),
          available: stock?.total_bottles ?? null,
        })),
      );
      if (data.length < 1000) return rows;
    }
  }

  async function customers() {
    const rows: SaleCustomer[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabase
        .from("customers")
        .select("id,name,phone,empties_deposit_required")
        .is("archived_at", null)
        .order("name")
        .order("id")
        .range(offset, offset + 999);
      if (error) throw new Error("Could not load customers.");
      rows.push(...data.map(customer => ({ ...customer, phone: customer.phone ?? "" })));
      if (data.length < 1000) return rows;
    }
  }

  const [
    productRows,
    customerRows,
    crateTypes,
    swapRules,
    bottleDeposit,
    crateDeposits,
  ] = await Promise.all([
    products(),
    customers(),
    supabase
      .from("crate_types")
      .select("id,name,is_legacy,pocket_count")
      .eq("is_legacy", false)
      .order("name")
      .order("id"),
    supabase
      .from("crate_swap_rules")
      .select("owed_crate_type_id,returned_crate_type_id")
      .order("owed_crate_type_id")
      .order("returned_crate_type_id"),
    supabase
      .from("bottle_deposit_price")
      .select("amount")
      .eq("id", 1)
      .maybeSingle(),
    supabase
      .from("crate_deposit_prices")
      .select("pocket_count,complete_crate_amount,crate_only_amount")
      .order("pocket_count"),
  ]);
  if (
    crateTypes.error ||
    swapRules.error ||
    bottleDeposit.error ||
    crateDeposits.error
  )
    throw new Error("Could not load empties rules.");

  return {
    products: productRows,
    customers: customerRows,
    crateTypes: crateTypes.data,
    swapRules: swapRules.data,
    bottleDepositPrice: bottleDeposit.data?.amount ?? null,
    crateDepositPrices: crateDeposits.data,
  };
}

export async function loadSaleCatalog(): Promise<SaleCatalog> {
  return loadCatalog(await requireOwner());
}

export async function refreshSaleCatalog() {
  const session = await ownerSession();
  if (!session.user) {
    if (isSaleSessionExpired(false, session.authError))
      return {
        error: saleSessionExpiredMessage,
        code: "session_expired" as const,
      };
    throw new Error(saleNetworkMessage);
  }
  if (!session.allowed) throw new Error(saleNetworkMessage);

  return { catalog: await loadCatalog(session.supabase) };
}

export async function loadCustomerMoneyOwed(customerId: string) {
  if (!validSaleReviewCustomerId(customerId))
    return { error: "Choose a customer first." };
  const session = await ownerSession();
  if (!session.user || !session.allowed)
    return { error: "Sign in again to check the customer's balance." };
  try {
    const { data, error } = await session.supabase
      .from("money_owed")
      .select("amount")
      .eq("customer_id", customerId)
      .maybeSingle();
    if (error) return { error: "Could not load the current balance. Try again." };
    const amount = data?.amount ?? 0;
    if (!Number.isSafeInteger(amount) || amount < 0)
      return { error: "Could not verify the customer balance. Try again." };
    return { amount };
  } catch {
    return { error: "Could not load the current balance. Try again." };
  }
}

/**
 * Check the catalogue and this customer's money balance in one Server
 * Function. Client-side Server Function calls are dispatched sequentially,
 * so running Promise.all on the client still makes checkout wait twice.
 * Both reads share one verified owner session and run concurrently here.
 * SaveSale performs its own authoritative revalidation.
 */
export async function reviewSaleInputs(customerId: string) {
  if (!validSaleReviewCustomerId(customerId))
    return { error: "Choose a customer first.", code: "customer_invalid" as const };
  const session = await ownerSession();
  if (!session.user) {
    if (isSaleSessionExpired(false, session.authError))
      return { error: saleSessionExpiredMessage, code: "session_expired" as const };
    return { error: saleNetworkMessage, code: "network_error" as const };
  }
  if (!session.allowed)
    return { error: saleNetworkMessage, code: "network_error" as const };

  try {
    const [catalog, owed] = await Promise.all([
      loadCatalog(session.supabase),
      session.supabase
        .from("money_owed")
        .select("amount")
        .eq("customer_id", customerId)
        .maybeSingle(),
    ]);
    if (owed.error)
      return { error: "Could not verify the customer's current balance. Try again.", code: "debt_unavailable" as const };
    const amount = owed.data?.amount ?? 0;
    if (!Number.isSafeInteger(amount) || amount < 0)
      return { error: "Could not verify the customer balance. Try again.", code: "debt_unavailable" as const };
    return { catalog, amount };
  } catch {
    return { error: saleNetworkMessage, code: "network_error" as const };
  }
}

export async function saveSale(requestId: string, draft: SaleDraft) {
  const splitEnabled = process.env.NEXT_PUBLIC_SPLIT_TENDER_ENABLED === "true";
  const multiEnabled = process.env.NEXT_PUBLIC_MULTI_TENDER_ENABLED === "true";
  // Stale tabs for rolled-back tender modes only reconcile an existing
  // request. Do not take a legacy receipt recovery through new pricing gates.
  const recoveryOnly = (draft?.paymentMode === "split" && !splitEnabled) ||
    (draft?.paymentMode === "multi" && !multiEnabled);
  if (!recoveryOnly) {
    const issue = checkoutPricingIssue(draft, "legacy");
    if (issue) return { error: issue, code: "pricing_required" as const };
  }
  const session = await ownerSession();
  if (!session.user) {
    if (isSaleSessionExpired(false, session.authError))
      return {
        error: saleSessionExpiredMessage,
        code: "session_expired" as const,
      };
    return { error: saleNetworkMessage, code: "network_error" as const };
  }
  if (!session.allowed)
    return { error: saleNetworkMessage, code: "network_error" as const };
  const supabase = session.supabase;
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      requestId,
    ) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(draft.businessDate) ||
    !/^\d+$/.test(draft.paid) ||
    !Number.isSafeInteger(Number(draft.paid)) ||
    !/^\d+$/.test(draft.oldDebtPaid) ||
    !Number.isSafeInteger(Number(draft.oldDebtPaid)) ||
    Number(draft.oldDebtPaid) > 2147483647
  )
    return { error: "Check the sale date and amount paid." };

  let splitLegs: ReturnType<typeof allocateSplitTender> | null = null;
  let multiLegs: ReturnType<typeof allocateMultiTender> | null = null;
  if (draft.paymentMode === "multi") {
    if (!multiEnabled)
      return recoverSplitSale(requestId, draft);
    try {
      multiLegs = allocateMultiTender(Number(draft.paid), Number(draft.oldDebtPaid), {
        methods: draft.multiMethods, received: draft.multiReceived,
        towardOldDebt: draft.multiOldDebt,
      });
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : "Check the payment methods and amounts." };
    }
  } else if (draft.paymentMode === "split") {
    if (!splitEnabled)
      // A stale open tab may still believe the flag is on after rollback.
      // Reconcile the original ID without retrying its financial write.
      return recoverSplitSale(requestId, draft);
    try {
      splitLegs = allocateSplitTender(Number(draft.paid), Number(draft.oldDebtPaid), {
        cash: draft.splitCash, transfer: draft.splitTransfer,
        ...(draft.splitCashToSale ? { cashToSale: draft.splitCashToSale } : {}),
      });
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : "Check Cash and Transfer amounts." };
    }
  } else if (
    (Number(draft.paid) > 0 || Number(draft.oldDebtPaid) > 0) &&
    !["cash", "transfer", "pos"].includes(draft.paymentMethod)
  ) {
    return { error: "Choose how the customer paid." };
  }
  let rpcStarted = false;
  try {
    const fresh = await loadCatalog(supabase);
    const customer = fresh.customers.find(
      (item) => item.id === draft.customerId,
    );
    if (!customer)
      return {
        error: inactiveSaleCustomerMessage,
        code: "customer_unavailable" as const,
      };

    const products = new Map(fresh.products.map(product => [product.id, product]));
    for (const line of draft.lines) {
      const product = products.get(line.productId);
      if (!product)
        return { error: "A drink in this sale is no longer available. Go back to Drinks and remove it before saving.", code: "product_unavailable" as const };
      // Same quantity/rate contract as the legacy RPC after the explicit
      // selection check above; an unpriced quantity never reaches that RPC.
      priceQuantity(product,line.quantity);
    }

    const empties = matchSaleEmpties(draft, fresh);
    if (draft.emptiesV2.mode === "exact" && !hasConfirmedAllReturned(draft, empties))
      return {
        error: "The expected empties have changed. Check the updated crates and bottles, then confirm again.",
        code: "empties_changed" as const,
      };
    assertSaleEmptiesResolved(empties);
    if (customer.empties_deposit_required && empties.hasShortage)
      throw new Error(
        "This customer requires a deposit for missing empties. Deposit handling for shortages is not enabled yet.",
      );

    const actual = actualSaleEmpties(draft, fresh);
    const resolutions = new Map(
      empties.lines.map((line) => [line.productId, line]),
    );

    const lines = draft.lines.map((line) => {
      if (!line.reviewExpected)
        throw new Error("Review current prices and stock before saving.");
      const resolved = resolutions.get(line.productId);
      if (!resolved) throw new Error("Check the returned empties.");
      return {
        productId: line.productId,
        quantity: line.quantity,
        cratesTaken: resolved.cratesOut,
        returnedCrates: resolved.cratesSettled,
        returnedBottles: resolved.bottlesSettled,
        ...(empties.decisions.length
          ? {
              emptyDecisions: empties.decisions.filter(
                (choice) => choice.productId === line.productId,
              ),
            }
          : {}),
        expected: line.reviewExpected,
      };
    });

    rpcStarted = true;
    const { data, error } = multiLegs
      ? await supabase.rpc("save_sale_multi_tender", {
          p_request_id: requestId,
          p_customer_id: draft.customerId,
          p_business_date: draft.businessDate,
          p_paid: Number(draft.paid),
          p_old_debt_paid: Number(draft.oldDebtPaid),
          p_tenders: multiLegs,
          p_lines: lines,
          p_returned_crates: actual.crates,
          p_returned_bottles: actual.bottles,
        })
      : splitLegs
      ? await supabase.rpc("save_sale_split_tender", {
          p_request_id: requestId,
          p_customer_id: draft.customerId,
          p_business_date: draft.businessDate,
          p_paid: Number(draft.paid),
          p_old_debt_paid: Number(draft.oldDebtPaid),
          p_tenders: splitLegs,
          p_lines: lines,
          p_returned_crates: actual.crates,
          p_returned_bottles: actual.bottles,
        })
      : await supabase.rpc("save_sale_with_old_debt_payment", {
          p_request_id: requestId,
          p_customer_id: draft.customerId,
          p_business_date: draft.businessDate,
          p_paid: Number(draft.paid),
          p_payment_method:
            Number(draft.paid) > 0 || Number(draft.oldDebtPaid) > 0 ? draft.paymentMethod : "not_recorded",
          p_old_debt_paid: Number(draft.oldDebtPaid),
          p_lines: lines,
          p_returned_crates: actual.crates,
          p_returned_bottles: actual.bottles,
        });

    if (error) {
      if (
        error.code === "22023" &&
        /customer is archived|customer (not found|no longer exists)/i.test(
          error.message,
        )
      )
        return {
          error: inactiveSaleCustomerMessage,
          code: "customer_unavailable" as const,
        };

      const safeMessage = safeDatabaseSaleErrorMessage(
        error.code,
        error.message,
      );
      if (safeMessage === saleUnexpectedErrorMessage) {
        console.error("[DepotFlow] save_sale_v2 response was not definitive", {
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        });
        return {
          error: saleSaveUncertainMessage,
          code: "save_uncertain" as const,
        };
      }
      return { error: safeMessage };
    }

    return {
      result: data as {
        id: string;
        total: number;
        paid: number;
        owing: number;
        customer: string;
        oldDebtPaid: number;
        oldDebtPaymentId: string | null;
        oldDebtReceiptRequestId: string | null;
        balanceAfter: number;
      },
    };
  } catch (cause) {
    if (rpcStarted) {
      console.error(
        "[DepotFlow] sale save response was lost or unknown",
        cause,
      );
      return {
        error: saleSaveUncertainMessage,
        code: "save_uncertain" as const,
      };
    }

    const safeMessage = safeCaughtSaleErrorMessage(cause);
    if (safeMessage === saleUnexpectedErrorMessage)
      console.error("[DepotFlow] unexpected pre-save failure", cause);
    return {
      error: safeMessage,
      ...(safeMessage === saleUnexpectedErrorMessage
        ? { code: "server_error" as const }
        : {}),
    };
  }
}


/** Positive-only original receipt lookup. An absent row is not a non-save fence. */
export async function recoverSingleSale(requestId: string, draft: SaleDraft) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId) ||
      !draft || draft.paymentMode !== "single")
    return { error: saleSaveUncertainMessage, code: "save_uncertain" as const };
  try {
    const session = await ownerSession();
    if(!session.allowed || !session.user)
      return !session.user && isSaleSessionExpired(false,session.authError)
        ? { error: saleSessionExpiredMessage, code: "session_expired" as const }
        : { error: saleSaveUncertainMessage, code: "save_uncertain" as const };
    // The shop owner's existing legacy sales SELECT policy applies. No
    // write, price lookup, or retry of an uncertain payment is performed.
    const { data: sale, error } = await session.supabase.from("sales")
      .select("id,customer_id,business_date,paid_amount,payment_method,account_receipt")
      .eq("request_id",requestId).eq("customer_id",draft.customerId)
      .eq("business_date",draft.businessDate).maybeSingle();
    const method = Number(draft.paid) > 0 || Number(draft.oldDebtPaid) > 0 ? draft.paymentMethod : "not_recorded";
    if (error || !sale || sale.paid_amount !== Number(draft.paid) || sale.payment_method !== method ||
        readAccountReceipt(sale.account_receipt)?.paidOld !== Number(draft.oldDebtPaid))
      return { error: saleSaveUncertainMessage, code: "save_uncertain" as const };
    return { recovered: { saleId:sale.id } } as const;
  } catch {
    return { error: saleSaveUncertainMessage, code: "save_uncertain" as const };
  }
}

/**
 * Fenced status reconciliation when split payments are rolled back.
 * NEVER retries the original financial write. A confirmed absent request ID is
 * fenced against late commits before its device draft is unlocked.
 */
export async function recoverSplitSale(requestId: string, draft: SaleDraft) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId))
    return { error: saleSaveUncertainMessage, code: "save_uncertain" as const };
  const session = await ownerSession();
  if (!session.user) {
    if (isSaleSessionExpired(false, session.authError))
      return { error: saleSessionExpiredMessage, code: "session_expired" as const };
    return { error: saleSaveUncertainMessage, code: "save_uncertain" as const };
  }
  if (!session.allowed)
    return { error: saleSaveUncertainMessage, code: "save_uncertain" as const };
  try {
    const supabase = session.supabase;
    // This RPC takes the original save lock, fencing an absent request. A
    // plain maybeSingle() cannot prove absence while a save is still running.
    const { data: check, error: checkError } = await supabase.rpc(
      "check_split_sale_request", { p_request_id: requestId },
    );
    if (checkError || !check || typeof check !== "object" ||
        !("state" in check))
      return { error: saleSaveUncertainMessage, code: "save_uncertain" as const };
    if (check.state === "absent") return {
      error: "This sale was not saved. Your payment amounts are preserved. Check them before retrying; do not combine different payment methods into one.",
      code: "sale_not_saved" as const,
    };
    if (check.state !== "saved")
      return { error: saleSaveUncertainMessage, code: "save_uncertain" as const };

    const { data: sale, error } = await supabase.from("sales")
      .select("id,customer_id,business_date,total_amount,paid_amount,payment_method,receipt_customer_name,split_request_hash,account_receipt")
      .eq("request_id", requestId).maybeSingle();
    if (error || !sale || sale.payment_method !== "mixed" ||
        !sale.split_request_hash || sale.customer_id !== draft.customerId ||
        sale.business_date !== draft.businessDate ||
        sale.paid_amount !== Number(draft.paid))
      return { error: saleSaveUncertainMessage, code: "save_uncertain" as const };
    const account = readAccountReceipt(sale.account_receipt);
    if (!account || account.paidOld !== Number(draft.oldDebtPaid))
      return { error: saleSaveUncertainMessage, code: "save_uncertain" as const };
    const expected = draft.paymentMode === "multi"
      ? allocateMultiTender(Number(draft.paid), Number(draft.oldDebtPaid), {
          methods: draft.multiMethods, received: draft.multiReceived,
          towardOldDebt: draft.multiOldDebt,
        })
      : allocateSplitTender(Number(draft.paid), Number(draft.oldDebtPaid), {
          cash: draft.splitCash, transfer: draft.splitTransfer,
          ...(draft.splitCashToSale ? { cashToSale: draft.splitCashToSale } : {}),
        });
    const { data: legs, error: legsError } = await supabase.from("sale_tender_legs")
      .select("method,sale_amount,old_debt_amount").eq("sale_id", sale.id);
    if (legsError || legs?.length !== expected.length ||
        expected.some((leg) => !legs.some((actual) =>
          actual.method === leg.method && actual.sale_amount === leg.saleAmount &&
          actual.old_debt_amount === leg.oldDebtAmount)))
      return { error: saleSaveUncertainMessage, code: "save_uncertain" as const };
    let debtPayment: { id: string; request_id: string } | null = null;
    if (account.paidOld > 0) {
      if (!account.debtPaymentReference)
        return { error: saleSaveUncertainMessage, code: "save_uncertain" as const };
      const debt = await supabase.from("customer_payments").select("id,request_id")
        .eq("receipt_number", account.debtPaymentReference).eq("customer_id", sale.customer_id).maybeSingle();
      if (debt.error || !debt.data)
        return { error: saleSaveUncertainMessage, code: "save_uncertain" as const };
      debtPayment = debt.data;
    }
    return { result: {
      id: sale.id, total: sale.total_amount, paid: sale.paid_amount,
      owing: sale.total_amount - sale.paid_amount,
      customer: sale.customer_id,
      oldDebtPaid: account.paidOld,
      oldDebtPaymentId: debtPayment?.id ?? null,
      oldDebtReceiptRequestId: debtPayment?.request_id ?? null,
      balanceAfter: account.cd,
    } };
  } catch {
    // Missing rows, connection failures or errors cannot establish non-save.
    return { error: saleSaveUncertainMessage, code: "save_uncertain" as const };
  }
}
