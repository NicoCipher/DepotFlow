"use server";
import { readSaleDepositAgreement, sameSaleDepositAgreement, type SaleDepositAgreement } from "@/domain/sale-deposit-quote";
import { readDepotDepositAgreementAvailability,readCombinedCarryDepositAvailability,readMixedPreviousBalanceAvailability } from "@/lib/businesses/sales-availability";
import { knownDepotCheckoutRejection } from "@/domain/depot-checkout-failure";
import { readDepotLooseRetailAvailability, readDepotCheckoutPriceVersion, readDepotIssuedCrateCapability, readDepotIssuedCrateExactAvailability, readEmptiesSettlementAvailability, readSplitOwedEmptiesAvailability, readBareCrateCheckoutAvailability, readOrdinaryBareCrateCheckoutAvailability } from "@/lib/businesses/sales-availability";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { checkoutDeposit, depositCheckoutIssueText, readCheckoutDepositRates, readSavedDeposit, type ReviewedDeposit, type SavedDeposit } from "@/domain/checkout-deposit";
import { isDrinkMethod, readSplitDrinkPayment, type DrinkMethod, type DrinkTender } from "@/domain/tenant-split-payment";
import { readAccountReceipt, type AccountReceipt } from "@/domain/account-receipt";
import { readMixedPreviousBalancePayment, type ExpectedMixedPreviousBalance, type MixedPreviousBalanceTender } from "@/domain/mixed-previous-balance-payment";
import { readMixedPreviousBalanceLedgerTenders } from "@/domain/mixed-previous-balance-receipt";
import { isUuid } from "@/domain/ids";
import { WALK_IN, walkInChoice, walkInPaymentMessage } from "@/domain/walk-in-sale";
import { emptySaleDraft, priceQuantity, reviewedLine, reviewedTotal, saleProductSetupIssue, type SaleCatalog, type SaleDraft, type DraftLine, type SaleQuantity } from "@/domain/sale-builder";
import { actualSaleEmpties, assertSaleEmptiesResolved, cratesTakenFor, hasConfirmedAllReturned, matchSaleEmpties } from "@/domain/sale-empties";

import { EXACT_CHECKOUT_PRICE_VERSION, FIVE_NAIRA_PRICE_VERSION, reviewExactCheckout } from "@/domain/exact-checkout-review";
import { canWriteOriginalCheckoutRehearsal } from "@/domain/original-checkout-rehearsal";
import { readIssuedCrateSaleRecovery } from "@/domain/depot-issued-crate-recovery";
import { readBareCrateLines, readBareCrateSaleRecovery, ordinaryBareCrateTenders, type BareCrateReceiptLine } from "@/domain/depot-bare-crate-recovery";
import { reviewIssuedCrateSale } from "@/domain/depot-issued-crate-checkout";
import { oweEmptiesForSaleOffer } from "@/domain/optional-sale-deposit";
import { readConfirmedIssuedCrate, type ConfirmedIssuedCrate } from "@/domain/depot-issued-crate-checkout";
import { emptyMultiAmounts } from "@/domain/multi-tenders";
import { matchesExpectedLooseRetailItems, type ExpectedLooseRetailItems } from "@/domain/loose-retail-receipt";
import { readDepotSaleQuantity } from "@/domain/shared-depot-checkout";

type ReviewedTerms = Omit<NonNullable<DraftLine["reviewExpected"]>, "stock">;
type Line = { productId: string; reviewed: ReviewedTerms; mode?:"retail"|"wholesale"; loosePriceMode?:"retail"; priceVersion?:string; quotedTotalKobo?:string } & Omit<SaleQuantity, "fraction"> & Partial<Pick<SaleQuantity, "fraction">>;
type Input = {
  businessId: string; requestId: string; sessionOwnerId: string; customerId: string; businessDate: string;
  paid: number; paymentMethod: DrinkMethod | "mixed"; tenders?: DrinkTender[]; lines: Line[];
  emptiesV2: SaleDraft["emptiesV2"];
  emptiesSettlement?: "owe-this-sale";
  splitOwedEmptiesReview?: string;
  deposit?: ReviewedDeposit & { method: DrinkMethod; intent?: "one-off" };
  previous?: { opening: number; amount: number; method: DrinkMethod|"mixed"; fullTenders?: MixedPreviousBalanceTender[] };
  /** Exact explicit cash and crate choices, accepted only by the scoped owner writer or disposable rehearsal. */
  issuedCrate?: ConfirmedIssuedCrate;
  bareCrates?: BareCrateReceiptLine[];
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SavedSale = { id: string; total: number; paid: number; owing: number; customer: string; deposit?: SavedDeposit; account?: AccountReceipt };
type SavedAmounts = Pick<SavedSale,"total"|"paid"|"owing"|"deposit"|"account">;
type SaleSaveResponse =
  | { kind: "rejected"; message: string }
  | { kind: "unknown"; message: string }
  | { kind: "saved"; sale: SavedSale };
const unresolved = (message: string): SaleSaveResponse => ({ kind: "unknown", message });

export async function getCheckoutPreviousBalance(businessId: string, customerId: string) {
  if (!isUuid(businessId) || !isUuid(customerId)) return null;
  const supabase=await createClient();
  const {data,error}=await supabase.rpc("owner_checkout_previous_balance",{p_business_id:businessId,p_customer_id:customerId});
  return !error && typeof data==="number" && Number.isSafeInteger(data) && data>=0 ? data : null;
}

export async function saveBusinessSale(input: Input): Promise<SaleSaveResponse> {
  const walkIn = input?.customerId === WALK_IN;
  if (!input || !isUuid(input.businessId) || !uuid.test(input.requestId) ||
      !isUuid(input.sessionOwnerId) || (!walkIn && !uuid.test(input.customerId)) || !/^\d{4}-\d{2}-\d{2}$/.test(input.businessDate) ||
      !Number.isSafeInteger(input.paid) || input.paid < 0 ||
      (!isDrinkMethod(input.paymentMethod) && input.paymentMethod !== "mixed") ||
      (input.deposit !== undefined && (!input.deposit || !isDrinkMethod(input.deposit.method))) ||
      !Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 100 ||
      input.lines.some((line) => !line || !uuid.test(line.productId) ||
        !readDepotSaleQuantity(line) || !line.reviewed || typeof line.reviewed !== "object" || Array.isArray(line.reviewed)) ||
      new Set(input.lines.map((line) => line.productId)).size !== input.lines.length ||
      !input.emptiesV2 || !["exact","actual"].includes(input.emptiesV2.mode)) {
    return unresolved("Check the customer, quantities, returned empties and payment details.");
  }

  if (input.previous !== undefined && (!input.previous || !Number.isSafeInteger(input.previous.opening) ||
      input.previous.opening > 2147483647 || !Number.isSafeInteger(input.previous.amount) ||
      input.previous.amount <= 0 || input.previous.amount > input.previous.opening ||
      (input.previous.method!=="mixed" && (!isDrinkMethod(input.previous.method)||input.previous.fullTenders!==undefined))))
    return unresolved("Check the previous-balance payment before recording this sale.");
  const issued=readConfirmedIssuedCrate(input.issuedCrate);
  if (input.issuedCrate!==undefined && !issued)
    return unresolved("Check the original crate and change before continuing.");
  const split = input.paymentMethod === "mixed" ? readSplitDrinkPayment(input.tenders,input.paid) : null;
  if ((input.paymentMethod === "mixed" && !split) || (input.paymentMethod !== "mixed" && input.tenders !== undefined))
    return unresolved("Check that the split payments add up to the amount paid for drinks.");
  const mixedPrevious=input.previous?.method==="mixed"
    ? readMixedPreviousBalancePayment(input.previous.fullTenders,input.paid,input.previous.amount) : null;
  if(input.previous?.method==="mixed" && (!mixedPrevious || walkIn || issued ||
    input.bareCrates!==undefined || input.emptiesSettlement!==undefined || input.deposit?.intent==="one-off" ||
    mixedPrevious.paymentMethod!==(input.paid===0?"not_recorded":input.paymentMethod) ||
    (input.paymentMethod==="mixed" && JSON.stringify(mixedPrevious.drinks)!==JSON.stringify(split))))
    return unresolved("Check the exact drinks and previous-balance payment amounts.");
  const bareCrates=readBareCrateLines(input.bareCrates);
  const combinedCarry=Boolean(bareCrates && input.deposit?.agreement?.refundPolicy==="per-piece" &&
    !split && !issued && !walkIn && !input.previous && input.emptiesSettlement===undefined);
  if (input.bareCrates!==undefined && (!bareCrates || walkIn || issued || input.previous || (input.deposit && !combinedCarry)))
    return unresolved("Review the separate empty crates and actual payment before saving.");

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return unresolved("Sign in again before recording this sale.");

  if(user.id !== input.sessionOwnerId) return unresolved("The signed-in account changed. Reload before recording a sale.");

  const { data: businesses, error: listError } = await supabase.rpc("list_my_businesses_for_setup");
  if (listError || !businesses?.some((b) =>
    b.business_id === input.businessId && b.business_status === "active" && b.member_kind === "owner")) {
    return unresolved("This depot is not available for sales on this account.");
  }

  if (issued) {
    const available=issued.exactPriceVersion
      ? await readDepotIssuedCrateExactAvailability(supabase,input.businessId,issued.exactPriceVersion)
      : (await readDepotIssuedCrateCapability(supabase,input.businessId)).canRecord;
    if (!available) return unresolved("Crate and change checkout is unavailable. Keep the original sale to check its status.");
  }

  if(mixedPrevious && !await readMixedPreviousBalanceAvailability(supabase,input.businessId))
    return unresolved("Mixed previous-balance payments are not available for this depot yet. Keep the actual amounts.");
  if(bareCrates && !await (split ? readBareCrateCheckoutAvailability : readOrdinaryBareCrateCheckoutAvailability)(supabase,input.businessId))
    return unresolved("Recording several separate crates is not available for this checkout.");
  if(combinedCarry && !await readCombinedCarryDepositAvailability(supabase,input.businessId))
    return unresolved("Carry-crate deposit checkout is not available yet. Keep this sale to check its status.");

  // The recovery RPC and its write fence are installed by one migration.
  // Never reach the old writer if the app deploys ahead of that migration.
  const statusArgs = { p_business_id: input.businessId, p_request_id: input.requestId };
  const capability = await supabase.rpc("check_business_sale_request", { ...statusArgs, p_close: false });
  if (capability.error || !capability.data || typeof capability.data !== "object" || Array.isArray(capability.data))
    return unresolved("Sale recovery is unavailable. This attempt did not send a sale to the writer.");
  if (capability.data.status !== "unknown")
    return unresolved("Check the original sale status before starting another.");

  async function rejectBeforeWrite(message: string): Promise<SaleSaveResponse> {
    // A different delivery of the same request may still be in flight. Only
    // a committed close lets the client discard the request reference.
    const verification = await supabase.rpc("check_business_sale_request", { ...statusArgs, p_close: true });
    if (!verification.error && verification.data && typeof verification.data === "object" &&
        !Array.isArray(verification.data) && verification.data.status === "closed") {
      return { kind: "rejected", message };
    }
    return unresolved(message + " Check the original request before starting another.");
  }

  const [customerResult, productResult] = await Promise.all([
    walkIn ? null : supabase.from("customers").select("id,business_id,name,phone,archived_at,empties_deposit_required")
      .eq("business_id", input.businessId).eq("id", input.customerId)
      .is("archived_at", null).maybeSingle(),
    supabase.from("products")
      .select("id,business_id,name,size,image_url,bottles_per_crate,full_crate_price,half_crate_price,quarter_crate_price,bottle_price,bottles_returnable,bottle_type,crate_type_id,crate_type:crate_types!products_crate_type_id_fkey(business_id,name,is_legacy,pocket_count,empty_family),stock!stock_product_id_fkey(total_bottles)")
      .eq("business_id", input.businessId).eq("is_active", true)
      .in("id", input.lines.map((line) => line.productId)),
  ]);
  const customer = walkIn ? walkInChoice :
    !customerResult?.error && customerResult?.data?.business_id === input.businessId ? customerResult.data : null;
  if (!customer) return rejectBeforeWrite("Choose an active customer from this depot.");
  if (bareCrates && !split && customer.empties_deposit_required && !combinedCarry) return rejectBeforeWrite("Carry crates with a required deposit need separate review.");
  if (productResult.error || !productResult.data || productResult.data.length !== input.lines.length ||
      productResult.data.some((p) => p.business_id !== input.businessId ||
        !p.crate_type || p.crate_type.business_id !== input.businessId))
    return rejectBeforeWrite("One or more drinks or crate types are no longer available in this depot.");

  const [crateResult,swapResult]=await Promise.all([
    supabase.from("crate_types").select("id,business_id,name,is_legacy,pocket_count")
      .eq("business_id",input.businessId).eq("is_legacy",false),
    supabase.from("crate_swap_rules").select("business_id,owed_crate_type_id,returned_crate_type_id")
      .eq("business_id",input.businessId),
  ]);
  if(crateResult.error||swapResult.error||
    crateResult.data?.some(row=>row.business_id!==input.businessId)||
    swapResult.data?.some(row=>row.business_id!==input.businessId))
    return rejectBeforeWrite("Could not verify this depot's empty-container rules.");
  const crateIds=new Set((crateResult.data??[]).map(crate=>crate.id));
  const fresh:SaleCatalog={
    products:productResult.data.map(p=>({
      id:p.id,name:p.name,size:p.size,image_url:p.image_url,
      bottles_per_crate:p.bottles_per_crate,
      full_crate_price:p.full_crate_price,half_crate_price:p.half_crate_price,
      quarter_crate_price:p.quarter_crate_price,bottle_price:p.bottle_price,
      available:p.stock?.total_bottles??null,crate_type_id:p.crate_type_id??"",
      crate_type:p.crate_type?{
        name:p.crate_type.name,is_legacy:p.crate_type.is_legacy,
        pocket_count:p.crate_type.pocket_count,empty_family:p.crate_type.empty_family,
      }:null,
      bottles_returnable:p.bottles_returnable,bottle_type:p.bottle_type,
    })),
    customers:[{
      id:customer.id,name:customer.name,phone:customer.phone ?? "",
      empties_deposit_required:customer.empties_deposit_required,
    }],
    crateTypes:(crateResult.data??[]).map(({id,name,is_legacy,pocket_count})=>({id,name,is_legacy,pocket_count})),
    swapRules:(swapResult.data??[]).filter(rule=>crateIds.has(rule.owed_crate_type_id)&&crateIds.has(rule.returned_crate_type_id))
      .map(({owed_crate_type_id,returned_crate_type_id})=>({owed_crate_type_id,returned_crate_type_id})),
    bottleDepositPrice:null,crateDepositPrices:[],
  };
  const hasLooseRetail=input.lines.some(line=>line.loosePriceMode!==undefined);
  const exact=input.lines.some(line=>line.loosePriceMode!==undefined||line.mode!==undefined||line.priceVersion!==undefined||line.quotedTotalKobo!==undefined);
  const syntheticExact=process.env.DEPOTFLOW_EXACT_CHECKOUT_E2E==="true"
    &&canWriteOriginalCheckoutRehearsal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
      process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.GITHUB_ACTIONS,process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,input.businessId);
  const exactVersion=exact ? ((await readDepotCheckoutPriceVersion(supabase,input.businessId)) ?? (syntheticExact ? EXACT_CHECKOUT_PRICE_VERSION : null)) : null;
  if (exact && (!exactVersion || input.lines.some(line=>line.priceVersion!==exactVersion))) {
    return rejectBeforeWrite("Checkout pricing changed. Refresh and review the sale again.");
  }
  if (hasLooseRetail && (issued || exactVersion!==FIVE_NAIRA_PRICE_VERSION || !await readDepotLooseRetailAvailability(supabase,input.businessId)))
    return rejectBeforeWrite("Separate loose-bottle pricing is not available for this checkout.");
  const byId=new Map(fresh.products.map(product=>[product.id,product]));
  const draftLines:DraftLine[]=[];
  for(const line of input.lines){
    const product=byId.get(line.productId);
    if(!product) return rejectBeforeWrite("A selected drink is no longer available in this depot.");
    const setupIssue=saleProductSetupIssue(product);
    if(setupIssue) return rejectBeforeWrite(product.name+": "+setupIssue);
    const quantity=readDepotSaleQuantity(line);
    if(!quantity) return rejectBeforeWrite("Check the drink quantities.");
    const checkedLine=reviewedLine({productId:product.id,quantity},product);
    const expected=checkedLine.reviewExpected;
    if(!expected) return rejectBeforeWrite("Review current prices and stock before saving.");
    // Don't replace terms the owner reviewed with current prices. The SQL
    // writer compares these same terms again after locking the product rows.
    // Stock is checked for sufficiency separately, not frozen at page load.
    const terms=(Object.keys(expected) as (keyof typeof expected)[]).filter(key=>key!=="stock");
    if(terms.some(key=>line.reviewed[key]!==expected[key]))
      return rejectBeforeWrite("A drink's price or setup changed. Refresh and review the sale again.");
    const stock=product.available;
    if(stock===null||!Number.isSafeInteger(stock)||stock<0)
      return rejectBeforeWrite("Starting stock has not been verified for every selected drink.");
    try {
      const checked=exact ? null : priceQuantity(product,quantity);
      if(checked&&(checked.totalBottles>2147483647 || checked.lineTotal>2147483647))
        return rejectBeforeWrite(product.name+": This sale line is too large.");
    } catch(cause) {
      return rejectBeforeWrite(product.name+": "+(cause instanceof Error?cause.message:"Check the quantity."));
    }
    draftLines.push(checkedLine);
  }

  let exactTotal:number|undefined;
  if(exactVersion) {
    try {
      const quote=reviewExactCheckout(input.lines.map((line,i)=>{
        if ((line.mode!=="retail"&&line.mode!=="wholesale")||line.priceVersion!==exactVersion)
          throw new Error("Review each drink’s selling mode before recording this sale.");
        return {productId:line.productId,mode:line.mode,quantity:draftLines[i].quantity, ...(line.loosePriceMode !== undefined ? {loosePriceMode:line.loosePriceMode} : {})};
      }),fresh.products,exactVersion);
      exactTotal=Number(quote.totalKobo)/100;
      if (input.lines.some(line=>line.quotedTotalKobo!==quote.totalKobo)||input.paid>exactTotal)
        return rejectBeforeWrite("The sale total changed. Review it before recording payment.");
    } catch(cause) {
      return rejectBeforeWrite(cause instanceof Error?cause.message:"Check the sale prices and stock.");
    }
  }

  const draft:SaleDraft={
    ...emptySaleDraft,
    customerId:input.customerId,
    lines:draftLines,
    step:"empties",
    businessDate:input.businessDate,
    paid:String(input.paid),
    paymentMethod:input.paymentMethod,
    emptiesV2:input.emptiesV2,
  };
  let empties;
  let actual;
  try{
    empties=matchSaleEmpties(draft,fresh);
    if(draft.emptiesV2.mode==="exact"&&!hasConfirmedAllReturned(draft,empties))
      return rejectBeforeWrite("Confirm that all expected empty crates and bottles came back, or enter the actual amounts returned.");
    assertSaleEmptiesResolved(empties);
    actual=actualSaleEmpties(draft,fresh);
  }catch(cause){
    return rejectBeforeWrite(cause instanceof Error?cause.message:"Check the returned empty containers.");
  }

  if (walkIn && (input.paid <= 0 || input.paid !== (exactTotal??reviewedTotal(draftLines)) ||
      input.previous || input.deposit || split || empties.hasShortage || empties.decisions.length > 0))
    return rejectBeforeWrite(walkInPaymentMessage);
  const oweEmpties=input.emptiesSettlement==="owe-this-sale";
  const oneOff=input.deposit?.intent==="one-off";
  const settlementReady=(oweEmpties||oneOff) && await readEmptiesSettlementAvailability(supabase,input.businessId);
  const splitOwedEmpties=Boolean(oweEmpties && split && !issued && settlementReady &&
    !walkIn && !input.deposit && !input.previous && empties.hasShortage &&
    await readSplitOwedEmptiesAvailability(supabase,input.businessId));
  if (input.emptiesSettlement!==undefined && (!oweEmpties || walkIn || input.deposit || input.previous ||
      (split&&!issued&&!splitOwedEmpties) || !empties.hasShortage ||
      !settlementReady))
    return rejectBeforeWrite("Review the empties owed before saving this sale.");
  if (splitOwedEmpties || input.splitOwedEmptiesReview!==undefined) {
    const currentOweKey=oweEmptiesForSaleOffer({enabled:splitOwedEmpties,businessId:input.businessId,
      draftId:input.requestId,customerId:input.customerId,businessDate:input.businessDate,empties});
    if (!currentOweKey || input.splitOwedEmptiesReview!==currentOweKey)
      return rejectBeforeWrite("The empties owed have changed. Review them again before saving.");
  }
  const required=customer.empties_deposit_required && !oweEmpties;
  if (input.deposit?.intent!==undefined&&!oneOff)
    return rejectBeforeWrite("Choose how to record this deposit again.");
  if (oneOff && (required || walkIn || input.previous || split || (!empties.hasShortage && !combinedCarry) ||
      !settlementReady))
    return rejectBeforeWrite("Review the one-off deposit on the Empties screen before saving.");
  const latest=(required||oneOff)&&(empties.hasShortage||combinedCarry)
    ? await supabase.rpc("owner_checkout_deposit_rates",{p_business_id:input.businessId}) : null;
  const agreement=input.deposit?.agreement===undefined?undefined:readSaleDepositAgreement(input.deposit.agreement);
  if (agreement===null || (agreement && (!(required||oneOff) || walkIn || issued || (bareCrates&&!combinedCarry) ||
    !await readDepotDepositAgreementAvailability(supabase,input.businessId)))) {
    return rejectBeforeWrite("This deposit agreement is unavailable for this checkout. Review the sale before saving.");
  }
  const quote=checkoutDeposit(required||oneOff,empties,latest&&!latest.error?readCheckoutDepositRates(latest.data):null,agreement,combinedCarry?bareCrates:undefined);
  if (quote.state==="blocked") return rejectBeforeWrite(depositCheckoutIssueText(quote,
    "crateTypeId" in quote ? fresh.crateTypes.find(crate=>crate.id===quote.crateTypeId)?.name : undefined));
  if ((quote.state==="ready" && (input.deposit?.amount!==quote.amount || input.deposit.revision!==quote.revision)) ||
      (quote.state==="none" && input.deposit!==undefined))
    return rejectBeforeWrite("The deposit changed. Refresh and review what to collect.");

  if (input.previous) {
    const current=await supabase.rpc("owner_checkout_previous_balance",{p_business_id:input.businessId,p_customer_id:input.customerId});
    if (current.error || current.data!==input.previous.opening)
      return rejectBeforeWrite("The previous balance could not be confirmed. Check it again before taking payment.");
  }

  if (quote.state==="ready" || input.previous) {
    const recovery=await supabase.rpc("check_business_deposit_sale_request",{...statusArgs,p_close:false});
    if (recovery.error || !recovery.data || typeof recovery.data!=="object" || Array.isArray(recovery.data))
      return rejectBeforeWrite("Deposit checkout is unavailable. No payment was recorded for this request.");
    if (recovery.data.status!=="unknown") return unresolved("Check the original sale status before starting another.");
  }

  const resolutions=new Map(empties.lines.map(line=>[line.productId,line]));
  const submittedLines=new Map(input.lines.map(line=>[line.productId,line]));
  const rpcLines=draft.lines.map(line=>{
    if(!line.reviewExpected) throw new Error("Review current prices and stock before saving.");
    const resolved=resolutions.get(line.productId);
    if(!resolved) throw new Error("Check the returned empties.");
    const submitted=submittedLines.get(line.productId);
    return {
      productId:line.productId,
      quantity:line.quantity,
      ...(exact&&submitted ? {mode:submitted.mode,priceVersion:submitted.priceVersion,quotedTotalKobo:submitted.quotedTotalKobo,...(submitted.loosePriceMode!==undefined?{loosePriceMode:submitted.loosePriceMode}:{})} : {}),
      cratesTaken:cratesTakenFor(draft,line),
      returnedCrates:resolved.cratesSettled,
      returnedBottles:resolved.bottlesSettled,
      ...(empties.decisions.length?{
        emptyDecisions:empties.decisions.filter(choice=>choice.productId===line.productId),
      }:{}),
      expected:line.reviewExpected,
    };
  });

  if (combinedCarry && (quote.state!=="ready" || !input.deposit || agreement?.refundPolicy!=="per-piece"))
    return rejectBeforeWrite("Review the separate carry-crate deposit before recording.");
  if (bareCrates && !split && !rpcLines.some(line=>line.quantity.bottles>0||line.quantity.fraction>0||Boolean(line.quantity.eighths)))
    return rejectBeforeWrite("Review extra carry crates after changing the drinks to whole crates.");

  const saleArgs = {
    p_business_id: input.businessId, p_request_id: input.requestId,
    p_customer_id: input.customerId, p_business_date: input.businessDate,
    p_paid: input.paid, p_payment_method: input.paid > 0 ? input.paymentMethod : "not_recorded",
    p_lines: rpcLines,
    p_returned_crates: actual.crates,
    p_returned_bottles: actual.bottles,
  };
  const {p_payment_method: paymentMethodForRpc, ...commonSaleArgs} = saleArgs;
  let issuedArgs: ReturnType<typeof reviewIssuedCrateSale> = null;
  if (issued) {
    if (issued.emptiesKey!==oweEmptiesForSaleOffer({enabled:settlementReady,businessId:input.businessId,
        draftId:input.requestId,customerId:input.customerId,businessDate:input.businessDate,empties}) ||
        walkIn || (exact ? !issued.exactPriceVersion || exactVersion!==issued.exactPriceVersion
          : issued.exactPriceVersion!==undefined) ||
        !split || !oweEmpties || oneOff || input.previous || input.deposit ||
        actual.crates.length || rpcLines.some(line=>line.cratesTaken!==0))
      return rejectBeforeWrite("Review the separate empty crate and split payments before saving.");
    const [identity,stock]=await Promise.all([
      supabase.from("crate_types").select("id,business_id,pocket_count,empty_family,is_legacy")
        .eq("business_id",input.businessId).eq("id",issued.crateTypeId).maybeSingle(),
      supabase.from("empty_crate_stock").select("quantity").eq("business_id",input.businessId)
        .eq("crate_type_id",issued.crateTypeId).maybeSingle(),
    ]);
    const crate=identity.data;
    if (identity.error || stock.error || !crate || crate.business_id!==input.businessId || !stock.data ||
        crate.empty_family!==issued.family || crate.pocket_count!==issued.pocketCount ||
        stock.data.quantity!==issued.observedStock)
      return rejectBeforeWrite("The selected empty crate or stock changed. Review the sale again.");
    issuedArgs=reviewIssuedCrateSale({
      businessId:input.businessId,customerId:input.customerId,requestId:input.requestId,businessDate:input.businessDate,
      reviewedAmount:exactTotal??reviewedTotal(draftLines),depositAmount:0,previousDebtPayment:0,explicitEmptiesOwed:true,
      payment:{ methods:["cash","transfer"], received:{...emptyMultiAmounts(),cash:issued.cashReceived,transfer:issued.transferReceived},
        towardOldDebt:emptyMultiAmounts(),changeStillOwed:true,namedCustomer:true,saleTotal:input.paid },
      crateReview:{businessId:input.businessId,customerId:input.customerId,selectedCrateId:issued.crateTypeId,
        confirmedCrateId:issued.crateTypeId,quantity:1,observedAvailable:stock.data.quantity},
      crate:{id:crate.id,businessId:crate.business_id,pocketCount:crate.pocket_count,
        family:crate.empty_family,isLegacy:crate.is_legacy},
    });
    if (!issuedArgs || split.length!==2 || split[0]?.method!=="cash" || split[1]?.method!=="transfer" ||
        split[0].amount!==issuedArgs.p_received_cash-issuedArgs.p_change_owed ||
        split[1].amount!==issuedArgs.p_received_transfer)
      return rejectBeforeWrite("The split amounts and unpaid change no longer match the reviewed sale.");
    const status=await supabase.rpc("owner_read_issued_crate_checkout_receipt",statusArgs);
    if (status.error || !status.data || typeof status.data!=="object" ||
        Array.isArray(status.data) || status.data.status!=="unknown")
      return unresolved("Check the original crate and change receipt before starting another sale.");
  }
  const {data,error}=combinedCarry && bareCrates && quote.state==="ready" && input.deposit && agreement
    ? await supabase.rpc("owner_save_checkout_ordinary_with_bare_crates_and_deposit",{
      ...commonSaleArgs,p_payment_method:paymentMethodForRpc,p_selection:bareCrates,
      p_deposit_revision:quote.revision,p_deposit_received:quote.amount,p_deposit_method:input.deposit.method,
      p_deposit_agreement:agreement,
    })
    : bareCrates && split
    ? await supabase.rpc("owner_save_checkout_split_with_bare_crates",{
      ...commonSaleArgs,p_tenders:split,p_selection:bareCrates,p_owes_empties:oweEmpties,
    })
    : bareCrates
    ? await supabase.rpc("owner_save_checkout_ordinary_with_bare_crates",{
      ...commonSaleArgs,p_payment_method:paymentMethodForRpc,p_selection:bareCrates,p_owes_empties:oweEmpties,
    })
    : issuedArgs
    ? issued?.exactPriceVersion
      ? await supabase.rpc("owner_save_issued_crate_checkout_exact",{
        ...issuedArgs,p_lines:rpcLines,p_returned_bottles:actual.bottles,p_price_version:issued.exactPriceVersion,
      })
      : await supabase.rpc("owner_save_issued_crate_checkout",{
      ...issuedArgs,p_lines:rpcLines,p_returned_bottles:actual.bottles,
    })
    : walkIn
    ? await supabase.rpc("save_walk_in_sale",{
      p_business_id:input.businessId,p_request_id:input.requestId,p_business_date:input.businessDate,
      p_paid:input.paid,p_payment_method:paymentMethodForRpc,p_lines:rpcLines,
      p_returned_crates:actual.crates,p_returned_bottles:actual.bottles,
    })
    : mixedPrevious && input.previous
    ? await supabase.rpc("save_business_sale_with_mixed_previous_balance",{...commonSaleArgs,
      p_opening:input.previous.opening,p_old_amount:input.previous.amount,p_full_tenders:mixedPrevious.fullTenders,
      p_deposit_revision:quote.state==="ready"?quote.revision:null,
      p_deposit_received:quote.state==="ready"?quote.amount:null,p_deposit_method:input.deposit?.method??null,
      ...(agreement?{p_deposit_agreement:agreement}:{})})
    : input.previous
    ? await supabase.rpc("save_business_sale_with_previous_balance",{...commonSaleArgs,p_payment_method:paymentMethodForRpc,
      p_opening:input.previous.opening,p_old_amount:input.previous.amount,p_old_method:input.previous.method,
      p_tenders:split,p_deposit_revision:quote.state==="ready"?quote.revision:null,
      p_deposit_received:quote.state==="ready"?quote.amount:null,p_deposit_method:input.deposit?.method??null,...(agreement?{p_deposit_agreement:agreement}:{})})
    : split && splitOwedEmpties
    ? await supabase.rpc("save_business_split_sale_with_empties_owed",{...commonSaleArgs,p_tenders:split})
    : split
    ? await supabase.rpc("save_business_split_sale",{...commonSaleArgs,p_tenders:split,
      p_deposit_revision:quote.state==="ready"?quote.revision:null,
      p_deposit_received:quote.state==="ready"?quote.amount:null,p_deposit_method:input.deposit?.method??null,...(agreement?{p_deposit_agreement:agreement}:{})})
    : quote.state==="ready" && input.deposit
      ? await supabase.rpc(oneOff?"save_business_sale_with_optional_deposit":"save_business_sale_with_deposit",{...commonSaleArgs,p_payment_method:paymentMethodForRpc,
        p_deposit_revision:quote.revision,p_deposit_received:quote.amount,p_deposit_method:input.deposit.method,...(agreement?{p_deposit_agreement:agreement}:{})})
      : await supabase.rpc(oweEmpties?"save_business_sale_with_empties_owed":"save_business_sale_v2",saleArgs);
  if (error) {
    const rejection = knownDepotCheckoutRejection(error.code, error.message, Boolean(issuedArgs), Boolean(mixedPrevious));
    if (rejection) {
      console.warn("[depot-checkout]", { phase: "save", reason: rejection.reason, code: error.code });
      return rejectBeforeWrite(rejection.message);
    }
    if (error.code==="22023" && error.message==="Checkout pricing changed. Refresh and review the sale again.")
      return rejectBeforeWrite(error.message);
    if (process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY === "I_VERIFY_DISPOSABLE_LOOPBACK_ONLY") {
      console.error("[business-sale-e2e] RPC rejected", { code: error.code, message: error.message });
    }
    const message = /business sales are not available|business operations are not available/i.test(error.message)
      ? "Sales for this depot have not been enabled yet."
      : /price or product details changed/i.test(error.message)
      ? "A drink's price or setup changed. Refresh and review the sale again."
      : /not enough stock/i.test(error.message)
      ? "There is not enough stock. Refresh and correct the quantity."
      : /amount paid cannot exceed/i.test(error.message)
      ? "The amount received cannot be more than the sale total."
      : "DepotFlow could not confirm whether this sale saved. Check its status before starting another.";
    return { kind: "unknown", message };
  }
  if (!data || typeof data !== "object" || Array.isArray(data) ||
      typeof data.id !== "string" || !isUuid(data.id) || data.businessId !== input.businessId || data.requestId !== input.requestId)
    return { kind: "unknown", message: "The save response could not be verified." };
  if (bareCrates) {
    const ordinaryMethod=input.paid===0 ? "not_recorded" : input.paymentMethod;
    const ordinary=ordinaryMethod==="cash"||ordinaryMethod==="transfer"||ordinaryMethod==="pos"||ordinaryMethod==="not_recorded"
      ? {method:ordinaryMethod,paid:input.paid} as const : null;
    const expected=split ? {extraEmptyCrates:bareCrates,tenders:split}
      : ordinary && {extraEmptyCrates:bareCrates,tenders:ordinaryBareCrateTenders(ordinary.method,ordinary.paid) ?? [],ordinaryPayment:ordinary};
    if (!expected || readBareCrateSaleRecovery({
      status:"saved",saleId:data.id,extraEmptyCrates:data.extraEmptyCrates,tenders:data.tenders,
    },expected).kind!=="saved") return unresolved("The outgoing crates and payment receipt could not be verified. Check the original sale.");
  }
  if (issuedArgs && !readIssuedCrateSaleRecovery({ ...data, status:"saved", saleId:data.id }, {
      receivedCash:issuedArgs.p_received_cash,receivedTransfer:issuedArgs.p_received_transfer,
      amount:issuedArgs.p_change_owed,crateTypeId:issuedArgs.p_crate_type_id,
      pocketCount:issuedArgs.p_crate_pockets,family:issuedArgs.p_crate_family,
  })) return unresolved("The crate and change receipt could not be verified. Check the original sale.");
  const deposit=readSavedDeposit(data.deposit);
  if (quote.state==="ready" && (!deposit || deposit.amount!==quote.amount || deposit.method!==input.deposit?.method || !sameSaleDepositAgreement(deposit.agreement,agreement)))
    return unresolved("The deposit receipt could not be verified. Check the last sale before recording another.");
  if (split) {
    const savedSplit=readSplitDrinkPayment(data.tenders,input.paid);
    if (JSON.stringify(savedSplit)!==JSON.stringify(split))
      return unresolved("The split payment receipt could not be verified. Check the last sale before recording another.");
  }
  const account=readAccountReceipt(data.account);
  if (input.previous && (!account || account.bd!==input.previous.opening || account.paidOld!==input.previous.amount ||
    account.paidSale!==input.paid || account.saleTotal!==data.total || account.oldDebtMethod!==input.previous.method))
    return unresolved("The previous-balance receipt could not be verified. Check the last sale before recording another.");
  if (mixedPrevious && input.previous && (
    JSON.stringify(readMixedPreviousBalancePayment(data.fullTenders,input.paid,input.previous.amount)?.fullTenders)
      !==JSON.stringify(mixedPrevious.fullTenders) ||
    JSON.stringify(account?.oldDebtTenders)!==JSON.stringify(mixedPrevious.older)))
    return unresolved("The exact previous-balance payment breakdown could not be verified. Check the original sale.");
  revalidatePath("/businesses/" + input.businessId + "/sales");
  if (account) revalidatePath(`/businesses/${input.businessId}/customers/${input.customerId}`);
  return { kind: "saved", sale: {...(data as SavedSale),...(deposit?{deposit}:{}),...(account?{account}:{})} };
}

export async function checkBusinessSale(input: {
  businessId: string; requestId: string; sessionOwnerId: string; close: boolean; requireDeposit?: boolean; expectedDepositAgreement?: SaleDepositAgreement|null; expectedMixedPrevious?: ExpectedMixedPreviousBalance; expectedLooseRetail?: ExpectedLooseRetailItems;
}): Promise<
  | { kind: "saved"; saleId: string; amounts?: SavedAmounts }
  | { kind: "closed" }
  | { kind: "unknown" }
  | { kind: "unavailable" }
> {
  if (!input || !isUuid(input.businessId) || !isUuid(input.requestId) ||
      !isUuid(input.sessionOwnerId) || typeof input.close !== "boolean") return { kind: "unavailable" };

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  // A stale tab from another owner cannot check/close with the new session.
  if (authError || !user || user.id !== input.sessionOwnerId) return { kind: "unavailable" };
  const args={p_business_id:input.businessId,p_request_id:input.requestId,p_close:input.close};
  const rich=await supabase.rpc("check_business_deposit_sale_request",args);
  const {data,error}=!input.requireDeposit&&input.expectedDepositAgreement===undefined&&!input.expectedLooseRetail?.length&&rich.error&&["PGRST202","42883"].includes(rich.error.code)
    ? await supabase.rpc("check_business_sale_request",args) : rich;
  if (error || !data || typeof data !== "object" || Array.isArray(data)) return { kind: "unavailable" };
  if (data.status === "saved" && typeof data.saleId === "string" && isUuid(data.saleId)) {
    if (!matchesExpectedLooseRetailItems(data.looseRetailItems,input.expectedLooseRetail??[])) return {kind:"unavailable"};
    const deposit=readSavedDeposit(data.deposit);
    if ((input.requireDeposit||data.deposit!=null||input.expectedDepositAgreement!==undefined)&&!deposit) return {kind:"unavailable"};
    if(input.expectedDepositAgreement!==undefined && !sameSaleDepositAgreement(input.expectedDepositAgreement,deposit?.agreement)) return {kind:"unavailable"};
    const account=readAccountReceipt(data.account);
    if (data.account!=null && (!account || account.paidSale!==data.paid || account.saleTotal!==data.total)) return {kind:"unavailable"};
    if(account?.oldDebtMethod==="mixed" || input.expectedMixedPrevious!==undefined) {
      const expected=input.expectedMixedPrevious;
      const allocation=expected && readMixedPreviousBalancePayment(expected.fullTenders,expected.paid,expected.oldPaid);
      if(!allocation || !account || account.oldDebtMethod!=="mixed" ||
         account.paidSale!==expected?.paid || account.paidOld!==expected?.oldPaid ||
         !account.debtPaymentReference || JSON.stringify(account.oldDebtTenders)!==JSON.stringify(allocation.older))
        return {kind:"unavailable"};
      const [legs,payment]=await Promise.all([
        supabase.from("sale_tender_legs").select("sale_id,method,sale_amount,old_debt_amount,old_debt_payment_id").eq("sale_id",data.saleId).limit(4),
        supabase.from("customer_payments").select("id,amount,method,receipt_status").eq("business_id",input.businessId)
          .eq("receipt_number",account.debtPaymentReference).maybeSingle(),
      ]);
      if(legs.error || !legs.data || payment.error || !payment.data || payment.data.method!=="mixed" ||
        payment.data.receipt_status!=="valid" || payment.data.amount!==account.paidOld || !readMixedPreviousBalanceLedgerTenders(legs.data,account,
          allocation.paymentMethod,data.saleId,payment.data.id)) return {kind:"unavailable"};
      const actual=readMixedPreviousBalancePayment(legs.data.map(row=>({
        method:row.method,saleAmount:row.sale_amount,oldDebtAmount:row.old_debt_amount,
      })),account.paidSale,account.paidOld);
      if(JSON.stringify(actual?.fullTenders)!==JSON.stringify(allocation.fullTenders)) return {kind:"unavailable"};
    }
    const {total,paid,owing}=data;
    const amounts=typeof total==="number"&&typeof paid==="number"&&typeof owing==="number"&&
      [total,paid,owing].every(n=>Number.isSafeInteger(n)&&n>=0)&&total===paid+owing
      ? {total,paid,owing,...(deposit?{deposit}:{}),...(account?{account}:{})}:undefined;
    if (deposit&&!amounts) return {kind:"unavailable"};
    return { kind: "saved", saleId: data.saleId, amounts };
  }
  if (data.status === "closed") return { kind: "closed" };
  return data.status === "unknown" ? { kind: "unknown" } : { kind: "unavailable" };
}
