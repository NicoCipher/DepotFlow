"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { checkoutDeposit, depositCheckoutIssueText, readCheckoutDepositRates, readSavedDeposit, type ReviewedDeposit, type SavedDeposit } from "@/domain/checkout-deposit";
import { isDrinkMethod, readSplitDrinkPayment, type DrinkMethod, type DrinkTender } from "@/domain/tenant-split-payment";
import { readAccountReceipt, type AccountReceipt } from "@/domain/account-receipt";
import { isUuid } from "@/domain/ids";
import { emptySaleDraft, reviewedLine, saleProductSetupIssue, type SaleCatalog, type SaleDraft, type DraftLine } from "@/domain/sale-builder";
import {matchCheckoutReturns,type ObservedCompleteReturn} from "@/domain/complete-return-checkout-bridge";
import {readDraftCompleteReturn} from "@/domain/sale-builder";
import {rehearsalCompleteReturnOptions} from "./rehearsal-complete-return-option";
import { actualSaleEmpties, assertSaleEmptiesResolved, cratesTakenFor, hasConfirmedAllReturned, matchSaleEmpties } from "@/domain/sale-empties";

type ReviewedTerms = Omit<NonNullable<DraftLine["reviewExpected"]>, "stock">;
type Line = { productId: string; crates: number; bottles: number; reviewed: ReviewedTerms };
type Input = {
  businessId: string; requestId: string; sessionOwnerId: string; customerId: string; businessDate: string;
  paid: number; paymentMethod: DrinkMethod | "mixed"; tenders?: DrinkTender[]; lines: Line[];
  emptiesV2: SaleDraft["emptiesV2"];
  deposit?: ReviewedDeposit & { method: DrinkMethod };
  previous?: { opening: number; amount: number; method: DrinkMethod };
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
  if (!input || !isUuid(input.businessId) || !uuid.test(input.requestId) ||
      !isUuid(input.sessionOwnerId) || !uuid.test(input.customerId) || !/^\d{4}-\d{2}-\d{2}$/.test(input.businessDate) ||
      !Number.isSafeInteger(input.paid) || input.paid < 0 ||
      (!isDrinkMethod(input.paymentMethod) && input.paymentMethod !== "mixed") ||
      (input.deposit !== undefined && (!input.deposit || !isDrinkMethod(input.deposit.method))) ||
      !Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 100 ||
      input.lines.some((line) => !line || !uuid.test(line.productId) ||
        !Number.isSafeInteger(line.crates) || line.crates < 0 ||
        !Number.isSafeInteger(line.bottles) || line.bottles < 0 ||
        line.crates + line.bottles < 1 || !line.reviewed || typeof line.reviewed !== "object" || Array.isArray(line.reviewed)) ||
      new Set(input.lines.map((line) => line.productId)).size !== input.lines.length ||
      !input.emptiesV2 || !["exact","actual"].includes(input.emptiesV2.mode)) {
    return unresolved("Check the customer, quantities, returned empties and payment details.");
  }

  if (input.previous !== undefined && (!input.previous || !Number.isSafeInteger(input.previous.opening) ||
      input.previous.opening > 2147483647 || !Number.isSafeInteger(input.previous.amount) ||
      input.previous.amount <= 0 || input.previous.amount > input.previous.opening || !isDrinkMethod(input.previous.method)))
    return unresolved("Check the previous-balance payment before recording this sale.");
  const split = input.paymentMethod === "mixed" ? readSplitDrinkPayment(input.tenders,input.paid) : null;
  if ((input.paymentMethod === "mixed" && !split) || (input.paymentMethod !== "mixed" && input.tenders !== undefined))
    return unresolved("Check that the split payments add up to the amount paid for drinks.");

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return unresolved("Sign in again before recording this sale.");

  if(user.id !== input.sessionOwnerId) return unresolved("The signed-in account changed. Reload before recording a sale.");

  const { data: businesses, error: listError } = await supabase.rpc("list_my_businesses_for_setup");
  if (listError || !businesses?.some((b) =>
    b.business_id === input.businessId && b.business_status === "active" && b.member_kind === "owner")) {
    return unresolved("This depot is not available for sales on this account.");
  }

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
    supabase.from("customers").select("id,business_id,name,phone,archived_at,empties_deposit_required")
      .eq("business_id", input.businessId).eq("id", input.customerId)
      .is("archived_at", null).maybeSingle(),
    supabase.from("products")
      .select("id,business_id,name,size,image_url,bottles_per_crate,full_crate_price,half_crate_price,quarter_crate_price,bottle_price,bottles_returnable,bottle_type,crate_type_id,crate_type:crate_types!products_crate_type_id_fkey(business_id,name,is_legacy,pocket_count,empty_family),stock!stock_product_id_fkey(total_bottles)")
      .eq("business_id", input.businessId).eq("is_active", true)
      .in("id", input.lines.map((line) => line.productId)),
  ]);
  if (customerResult.error || !customerResult.data || customerResult.data.business_id !== input.businessId)
    return rejectBeforeWrite("Choose an active customer from this depot.");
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
      id:customerResult.data.id,name:customerResult.data.name,phone:customerResult.data.phone,
      empties_deposit_required:customerResult.data.empties_deposit_required,
    }],
    crateTypes:(crateResult.data??[]).map(({id,name,is_legacy,pocket_count})=>({id,name,is_legacy,pocket_count})),
    swapRules:(swapResult.data??[]).filter(rule=>crateIds.has(rule.owed_crate_type_id)&&crateIds.has(rule.returned_crate_type_id))
      .map(({owed_crate_type_id,returned_crate_type_id})=>({owed_crate_type_id,returned_crate_type_id})),
    bottleDepositPrice:null,crateDepositPrices:[],
  };
  const byId=new Map(fresh.products.map(product=>[product.id,product]));
  const draftLines:DraftLine[]=[];
  for(const line of input.lines){
    const product=byId.get(line.productId);
    if(!product) return rejectBeforeWrite("A selected drink is no longer available in this depot.");
    const setupIssue=saleProductSetupIssue(product);
    if(setupIssue) return rejectBeforeWrite(product.name+": "+setupIssue);
    const checkedLine=reviewedLine({
      productId:product.id,
      quantity:{crates:line.crates,fraction:0,bottles:line.bottles},
    },product);
    const expected=checkedLine.reviewExpected;
    if(!expected) return rejectBeforeWrite("Review current prices and stock before saving.");
    // Don't replace terms the owner reviewed with current prices. The SQL
    // writer compares these same terms again after locking the product rows.
    // Stock is checked for sufficiency separately, not frozen at page load.
    const terms=(Object.keys(expected) as (keyof typeof expected)[]).filter(key=>key!=="stock");
    if(terms.some(key=>line.reviewed[key]!==expected[key]))
      return rejectBeforeWrite("A drink's price or setup changed. Refresh and review the sale again.");
    const stock=product.available;
    const quantity=line.crates*product.bottles_per_crate+line.bottles;
    if(stock===null||!Number.isSafeInteger(stock)||stock<0)
      return rejectBeforeWrite("Starting stock has not been verified for every selected drink.");
    if(!Number.isSafeInteger(quantity)||quantity<1||quantity>stock)
      return rejectBeforeWrite("Not enough stock for "+product.name+". Review the quantity.");
    draftLines.push(checkedLine);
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
  let completeReturnSet:ObservedCompleteReturn|undefined;
  try{
    const proposed=draft.emptiesV2.completeReturnSet;
    if(proposed!==undefined){
      const observed=readDraftCompleteReturn(proposed);
      const options=observed?await rehearsalCompleteReturnOptions(supabase,input.businessId,[observed.owedProductId]):[];
      const option=observed&&options.find(choice=>choice.version===observed.version&&choice.owedProductId===observed.owedProductId&&
        choice.offeredCatalogueId===observed.offeredCatalogueId&&choice.crateTypeId===observed.crateTypeId);
      if(!observed||!option) return rejectBeforeWrite("Remove the unavailable swap and review the empty returns.");
      const result=matchCheckoutReturns(draft,fresh,{option,observed});
      empties=result.match;
      actual=result.actual;
      completeReturnSet=result.completeReturnSet;
    }else{
      empties=matchSaleEmpties(draft,fresh);
      actual=actualSaleEmpties(draft,fresh);
    }
    if(draft.emptiesV2.mode==="exact"&&!hasConfirmedAllReturned(draft,empties))
      return rejectBeforeWrite("Confirm that all expected empty crates and bottles came back, or enter the actual amounts returned.");
    assertSaleEmptiesResolved(empties);
  }catch(cause){
    return rejectBeforeWrite(cause instanceof Error?cause.message:"Check the returned empty containers.");
  }

  const required=customerResult.data.empties_deposit_required;
  const latest=required&&empties.hasShortage
    ? await supabase.rpc("owner_checkout_deposit_rates",{p_business_id:input.businessId}) : null;
  const quote=checkoutDeposit(required,empties,latest&&!latest.error?readCheckoutDepositRates(latest.data):null);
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
  const rpcLines=draft.lines.map(line=>{
    if(!line.reviewExpected) throw new Error("Review current prices and stock before saving.");
    const resolved=resolutions.get(line.productId);
    if(!resolved) throw new Error("Check the returned empties.");
    return {
      productId:line.productId,
      quantity:line.quantity,
      cratesTaken:cratesTakenFor(draft,line),
      returnedCrates:resolved.cratesSettled,
      returnedBottles:resolved.bottlesSettled,
      ...(empties.decisions.length?{
        emptyDecisions:empties.decisions.filter(choice=>choice.productId===line.productId),
      }:{}),
      ...(completeReturnSet?.owedProductId===line.productId?{completeReturnSet}:{}),
      expected:line.reviewExpected,
    };
  });

  const saleArgs = {
    p_business_id: input.businessId, p_request_id: input.requestId,
    p_customer_id: input.customerId, p_business_date: input.businessDate,
    p_paid: input.paid, p_payment_method: input.paid > 0 ? input.paymentMethod : "not_recorded",
    p_lines: rpcLines,
    p_returned_crates: actual.crates,
    p_returned_bottles: actual.bottles,
  };
  const {p_payment_method: paymentMethodForRpc, ...commonSaleArgs} = saleArgs;
  const {data,error}=input.previous
    ? await supabase.rpc("save_business_sale_with_previous_balance",{...commonSaleArgs,p_payment_method:paymentMethodForRpc,
      p_opening:input.previous.opening,p_old_amount:input.previous.amount,p_old_method:input.previous.method,
      p_tenders:split,p_deposit_revision:quote.state==="ready"?quote.revision:null,
      p_deposit_received:quote.state==="ready"?quote.amount:null,p_deposit_method:input.deposit?.method??null})
    : split
    ? await supabase.rpc("save_business_split_sale",{...commonSaleArgs,p_tenders:split,
      p_deposit_revision:quote.state==="ready"?quote.revision:null,
      p_deposit_received:quote.state==="ready"?quote.amount:null,p_deposit_method:input.deposit?.method??null})
    : quote.state==="ready" && input.deposit
      ? await supabase.rpc("save_business_sale_with_deposit",{...commonSaleArgs,p_payment_method:paymentMethodForRpc,
        p_deposit_revision:quote.revision,p_deposit_received:quote.amount,p_deposit_method:input.deposit.method})
      : await supabase.rpc("save_business_sale_v2",saleArgs);
  if (error) {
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
  const deposit=readSavedDeposit(data.deposit);
  if (quote.state==="ready" && (!deposit || deposit.amount!==quote.amount || deposit.method!==input.deposit?.method))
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
  revalidatePath("/businesses/" + input.businessId + "/sales");
  if (account) revalidatePath(`/businesses/${input.businessId}/customers/${input.customerId}`);
  return { kind: "saved", sale: {...(data as SavedSale),...(deposit?{deposit}:{}),...(account?{account}:{})} };
}

export async function checkBusinessSale(input: {
  businessId: string; requestId: string; sessionOwnerId: string; close: boolean;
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
  const {data,error}=rich.error&&["PGRST202","42883"].includes(rich.error.code)
    ? await supabase.rpc("check_business_sale_request",args) : rich;
  if (error || !data || typeof data !== "object" || Array.isArray(data)) return { kind: "unavailable" };
  if (data.status === "saved" && typeof data.saleId === "string" && isUuid(data.saleId)) {
    const deposit=readSavedDeposit(data.deposit);
    if (data.deposit!=null&&!deposit) return {kind:"unavailable"};
    const account=readAccountReceipt(data.account);
    if (data.account!=null && (!account || account.paidSale!==data.paid || account.saleTotal!==data.total)) return {kind:"unavailable"};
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
