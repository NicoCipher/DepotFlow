import { isUuid } from "./ids.ts";
import { previewCheckoutChangeOwed } from "./checkout-change-owed.ts";
import { readConfirmedIssuedCrate } from "./depot-issued-crate-checkout.ts";
import { allocateMultiTender } from "./multi-tenders.ts";
import { allocateSplitTender, MAX_TENDER_NAIRA } from "./sale-tenders.ts";
import { WALK_IN, walkInPaymentMessage } from "./walk-in-sale.ts";
import { reviewedTotal, type SaleDraft, type SaleQuantity } from "./sale-builder.ts";
import { isDrinkMethod, readSplitDrinkPayment, type DrinkMethod, type DrinkTender } from "./tenant-split-payment.ts";
import { exactDraftQuote } from "./exact-checkout-draft.ts";
import type { ExactCheckoutPriceVersion } from "./exact-checkout-review.ts";
import { readMixedPreviousBalancePayment, type MixedPreviousBalanceTender } from "./mixed-previous-balance-payment.ts";
import { readCarryDepositProof, type ReviewedDeposit } from "./checkout-deposit.ts";
import { readSaleDepositAgreement, sameSaleDepositAgreement } from "./sale-deposit-quote.ts";
import { readBareCrateLines, ordinaryBareCrateTenders, type ExpectedBareCrateReceipt } from "./depot-bare-crate-recovery.ts";

export type ConfirmedDepotPayment = {
  /** Checked against the current ledger again at save. Required only when paying earlier debt. */
  previousBalance?: number;
  exactPricing?: boolean;
  exactPriceVersion?: ExactCheckoutPriceVersion;
  /** Only provided after the operator confirms collecting this exact quote. */
  deposit?: ReviewedDeposit & { method: DrinkMethod; intent?: "one-off" };
};

function checkedMoney(value: string, label: string) {
  if (!/^\d{1,10}$/.test(value)) throw new Error("Check the "+label+".");
  const n=Number(value);
  if (!Number.isSafeInteger(n)||n>MAX_TENDER_NAIRA) throw new Error("Check the "+label+".");
  return n;
}
const validMoney=(n:unknown): n is number => typeof n==="number"&&Number.isSafeInteger(n)&&n>=0&&n<=MAX_TENDER_NAIRA;

// The simpler depot checkout omits the partial fields on whole/bottle sales.
export function readDepotSaleQuantity(line: {
  crates: unknown; bottles: unknown; fraction?: unknown; eighths?: unknown;
}): SaleQuantity | null {
  const { crates, bottles } = line;
  const fraction = line.fraction === undefined ? 0 : line.fraction;
  const eighths = line.eighths === undefined ? 0 : line.eighths;
  const count = (value: unknown): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 999_999_999;
  if (!count(crates) || !count(bottles) ||
      (fraction !== 0 && fraction !== 1 && fraction !== 2 && fraction !== 3) ||
      (eighths !== 0 && eighths !== 1 && eighths !== 3 && eighths !== 5 && eighths !== 7) ||
      (fraction !== 0 && eighths !== 0) ||
      (crates === 0 && bottles === 0 && fraction === 0 && eighths === 0)) return null;
  return { crates, fraction, ...(eighths ? { eighths } : {}), bottles };
}

/**
 * Translate the original checkout draft, never re-price it, reclassify
 * empties, or silently register split money under another method.
 * Authorization and authoritative stock and money validation remain in the
 * existing depot writer. Do not call that writer on an uncertain retry.
 */
export function prepareSharedDepotSale(
  scope: {businessId:string;sessionOwnerId:string},
  requestId: string,
  draft: SaleDraft,
  confirmed: ConfirmedDepotPayment,
  exactPricing=false,
  allowOneOff=false,
  allowSplitOwedEmpties=false,
  allowBareCrates=false,
  allowOrdinaryBareCrates=false,
  allowCombinedCarryDeposit=false,
  allowMixedPreviousBalance=false,
) {
  if (draft.issuedCrate !== undefined) throw new Error("Use the exact reviewed crate and change flow for this sale.");
  const bareCrates=readBareCrateLines(draft.bareCrates);
  if (draft.bareCrates!==undefined && ((!allowBareCrates && !allowOrdinaryBareCrates) || !bareCrates))
    throw new Error("Review the separate empty crates before saving.");
  const {businessId,sessionOwnerId}=scope;
  const choseOneOff = draft.optionalDepositKey !== undefined;
  const oneOff = confirmed?.deposit?.intent === "one-off";
  // An unconfirmed or disabled choice must not fall through to a plain sale.
  if ((choseOneOff || oneOff) && (!allowOneOff || !choseOneOff || !oneOff ||
    typeof draft.optionalDepositKey !== "string" || !draft.optionalDepositKey))
    throw new Error("This one-off deposit is not confirmed for recording.");
  const oweEmpties = draft.oweEmptiesKey !== undefined;
  if (oweEmpties && (!allowOneOff || choseOneOff || confirmed?.deposit !== undefined ||
    typeof draft.oweEmptiesKey !== "string" || !draft.oweEmptiesKey.startsWith('["owe-empties-this-sale-v1",')))
    throw new Error("Confirm the empties owed before recording this sale.");
  if ((oneOff || oweEmpties) && ((draft.paymentMode !== "single" && (oneOff || !allowSplitOwedEmpties)) || Number(draft.oldDebtPaid) !== 0))
    throw new Error("Use one payment method for the drinks and record old-debt payments separately.");
  if (![businessId,sessionOwnerId,requestId].every(isUuid) || (draft.customerId !== WALK_IN && !isUuid(draft.customerId)))
    throw new Error("Choose the depot and customer again.");
  if (draft.step!=="review"||!/^\d{4}-\d{2}-\d{2}$/.test(draft.businessDate))
    throw new Error("Review the sale before recording it.");
  if (!Array.isArray(draft.lines)||draft.lines.length<1||draft.lines.length>100)
    throw new Error("Check the drinks in this sale.");
  if (draft.lines.some(line=>line.loosePriceMode !== undefined) && (!exactPricing || draft.extraEmpties !== undefined))
    throw new Error("Separate loose-bottle pricing is unavailable for this checkout choice.");
  const exact=exactPricing ? exactDraftQuote(draft.lines, undefined, confirmed?.exactPriceVersion) : undefined;
  const exactLines=new Map(exact?.lines.map(line=>[line.productId,line]));
  const lines=draft.lines.map(line=>{
    const quantity = readDepotSaleQuantity(line.quantity);
    if (!isUuid(line.productId) || !quantity)
      throw new Error("Check the drink quantities.");
    if (!line.reviewExpected)
      throw new Error("Review current prices and stock before saving.");
    const {full,half,quarter,bottle,size,crate,returnable,bottleType}=line.reviewExpected;
    return {productId:line.productId,...quantity,reviewed:{full,half,quarter,bottle,size,crate,returnable,bottleType},
      ...(exact ? {mode:exactLines.get(line.productId)?.mode,priceVersion:exact.priceVersion,quotedTotalKobo:exact.totalKobo, ...(exactLines.get(line.productId)?.loosePriceMode === "retail" ? {loosePriceMode:"retail" as const} : {})} : {})};
  });
  const total=exact ? Number(exact.totalKobo)/100 : reviewedTotal(draft.lines);
  const paid=checkedMoney(draft.paid,"drinks payment");
  const paidOld=checkedMoney(draft.oldDebtPaid,"previous-balance payment");
  if (paid>total) throw new Error("Drinks payment exceeds the amount due.");

  let paymentMethod: DrinkMethod|"mixed" = "cash";
  let oldMethod: DrinkMethod|"mixed"|undefined;
  let fullTenders:MixedPreviousBalanceTender[]|undefined;
  let tenders: DrinkTender[]|undefined;
  if (draft.paymentMode==="single") {
    if (paid>0||paidOld>0) {
      if (!isDrinkMethod(draft.paymentMethod)) throw new Error("Choose a payment method.");
      paymentMethod=draft.paymentMethod;
      oldMethod=draft.paymentMethod;
    }
  } else if (draft.paymentMode==="split"||draft.paymentMode==="multi") {
    const legs=draft.paymentMode==="split"
      ? allocateSplitTender(paid,paidOld,{cash:draft.splitCash,transfer:draft.splitTransfer,
        ...(draft.splitCashToSale?{cashToSale:draft.splitCashToSale}:{})})
      : allocateMultiTender(paid,paidOld,{methods:draft.multiMethods,received:draft.multiReceived,towardOldDebt:draft.multiOldDebt});
    const drinks=legs.filter(leg=>leg.saleAmount>0).map(leg=>({method:leg.method,amount:leg.saleAmount}));
    if(drinks.length===1) paymentMethod=drinks[0].method;
    if(drinks.length>1) {
      const verified=readSplitDrinkPayment(drinks,paid);
      if(!verified) throw new Error("Check how the drinks were paid.");
      paymentMethod="mixed";
      tenders=verified;
    }
    const old=legs.filter(leg=>leg.oldDebtAmount>0);
    if(old.length>1) {
      if(!allowMixedPreviousBalance || bareCrates || draft.extraEmpties!==undefined || oneOff || oweEmpties)
        throw new Error("The depot writer cannot split a previous-balance payment with these checkout choices. Keep the actual amounts.");
      const allocation=readMixedPreviousBalancePayment(legs.map(leg=>({
        method:leg.method,saleAmount:leg.saleAmount,oldDebtAmount:leg.oldDebtAmount,
      })),paid,paidOld);
      if(!allocation) throw new Error("Check the exact previous-balance payment methods.");
      fullTenders=allocation.fullTenders;
      oldMethod="mixed";
    } else oldMethod=old[0]?.method;
  } else throw new Error("Check the payment methods.");

  const opening=confirmed?.previousBalance;
  let previous: {opening:number;amount:number;method:DrinkMethod|"mixed";fullTenders?:MixedPreviousBalanceTender[]}|undefined;
  if (paidOld>0) {
    if (!validMoney(opening)||opening<paidOld||!oldMethod)
      throw new Error("Verify the previous balance before recording its payment.");
    previous={opening,amount:paidOld,method:oldMethod,...(fullTenders?{fullTenders}:{})};
  }
  const deposit=confirmed?.deposit;
  const agreement=draft.depositAgreement===undefined?undefined:readSaleDepositAgreement(draft.depositAgreement);
  if (agreement===null || !sameSaleDepositAgreement(agreement,deposit?.agreement))
    throw new Error("Confirm the original deposit agreement before recording.");
  const combined=Boolean(bareCrates && deposit && allowCombinedCarryDeposit && agreement?.refundPolicy==="per-piece" &&
    !tenders && draft.paymentMode==="single" && !paidOld && !oweEmpties && draft.extraEmpties===undefined);
  if (agreement && ((bareCrates && !combined) || draft.extraEmpties!==undefined || oweEmpties))
    throw new Error("This deposit agreement cannot be combined with separate empties choices.");

  if(deposit!==undefined&&(!deposit||!validMoney(deposit.amount)||deposit.amount===0||
    !Number.isSafeInteger(deposit.revision)||deposit.revision<=0||!isDrinkMethod(deposit.method)))
    throw new Error("Confirm the deposit and how it was paid.");
  if (draft.customerId === WALK_IN && (paid <= 0 || paid !== total || paidOld > 0 || deposit || draft.paymentMode !== "single"))
    throw new Error(walkInPaymentMessage);
  if (bareCrates && !tenders && !lines.some(line=>line.bottles>0||line.fraction>0||Boolean(line.eighths)))
    throw new Error("Review extra carry crates after changing the drinks to whole crates.");
  if (bareCrates && (paidOld!==0 || (deposit && !combined) || draft.customerId===WALK_IN || (tenders ? !allowBareCrates || paid!==total : !allowOrdinaryBareCrates || draft.paymentMode!=="single")))
    throw new Error("This separate-crate checkout needs the full drinks amount for split payments, or supported ordinary payment, without old-debt or deposit collection.");
  if(!validMoney(paid+paidOld+(deposit?.amount??0)))
    throw new Error("Total payment is too large.");
  return {
    businessId,sessionOwnerId,requestId,customerId:draft.customerId,businessDate:draft.businessDate,
    paid,paymentMethod,lines,emptiesV2:draft.emptiesV2,
    ...(oweEmpties?{emptiesSettlement:"owe-this-sale" as const,
      ...(tenders && typeof draft.oweEmptiesKey==="string"?{splitOwedEmptiesReview:draft.oweEmptiesKey}:{})}:{}),
    ...(tenders?{tenders}:{}),...(previous?{previous}:{}),...(bareCrates?{bareCrates}:{}),
    ...(deposit?{deposit:{amount:deposit.amount,revision:deposit.revision,method:deposit.method,...(agreement?{agreement}:{}),...(oneOff?{intent:"one-off" as const}:{})}}:{}),
  };
}

/** Reconstruct only already-confirmed receipt facts, never prices or stock.
 * A corrupt or partially restored draft cannot use the generic recovery path. */
export function expectedBareCrateReceipt(draft:SaleDraft):ExpectedBareCrateReceipt|null {
  const extraEmptyCrates=readBareCrateLines(draft.bareCrates);
  const carryProof=readCarryDepositProof(draft.confirmedCarryDeposit);
  if(!extraEmptyCrates || draft.issuedCrate!==undefined ||
    (draft.optionalDepositKey!==undefined && (!carryProof || carryProof.intent!=="one-off")) ||
    ((draft.confirmedCarryDeposit!==undefined || draft.depositAgreement!==undefined) && !carryProof) ||
    (carryProof && (!sameSaleDepositAgreement(draft.depositAgreement,carryProof.agreement) ||
      (carryProof.intent==="one-off")!==(typeof draft.optionalDepositKey==="string"))) ||
    draft.oldDebtPaid!=="0" || !isUuid(draft.customerId)) return null;
  try {
    const paid=checkedMoney(draft.paid,"drinks payment");
    if(draft.paymentMode==="single") {
      const method=paid===0?"not_recorded":draft.paymentMethod;
      if(method!=="cash"&&method!=="transfer"&&method!=="pos"&&method!=="not_recorded") return null;
      const tenders=ordinaryBareCrateTenders(method,paid);
      return tenders?{extraEmptyCrates,tenders,ordinaryPayment:{method,paid}}:null;
    }
    const apportioned=draft.paymentMode==="split"
      ? allocateSplitTender(paid,0,{cash:draft.splitCash,transfer:draft.splitTransfer,
        ...(draft.splitCashToSale?{cashToSale:draft.splitCashToSale}:{})})
      : draft.paymentMode==="multi"
        ? allocateMultiTender(paid,0,{methods:draft.multiMethods,received:draft.multiReceived,towardOldDebt:draft.multiOldDebt})
        : null;
    const tenders=apportioned && readSplitDrinkPayment(
      apportioned.filter(leg=>leg.saleAmount>0).map(leg=>({method:leg.method,amount:leg.saleAmount})),paid);
    return tenders?{extraEmptyCrates,tenders}:null;
  } catch { return null; }
}

export function sharedDepotReceiptPath(businessId:string,saleId:string) {
  if(!isUuid(businessId)||!isUuid(saleId)) throw new Error("The depot receipt could not be verified.");
  return `/businesses/${businessId}/sales/${saleId}/receipt`;
}


export function reviewedIssuedCrateDraft(draft:SaleDraft) {
  const crate=readConfirmedIssuedCrate(draft.issuedCrate);
  if (!crate || draft.oweEmptiesKey!==crate.emptiesKey || draft.optionalDepositKey!==undefined || draft.depositAgreement!==undefined ||
      draft.paymentMode!=="multi" || draft.oldDebtPaid!=="0" ||
      draft.multiMethods.length!==2 || !draft.multiMethods.includes("cash") ||
      !draft.multiMethods.includes("transfer") ||
      draft.multiReceived.cash!==crate.cashReceived || draft.multiReceived.transfer!==crate.transferReceived) return null;
  let total: number | null;
  try {
    total=crate.exactPriceVersion
      ? Number(exactDraftQuote(draft.lines,undefined,crate.exactPriceVersion).totalKobo)/100
      : reviewedTotal(draft.lines);
  } catch { return null; }
  const change=previewCheckoutChangeOwed({methods:draft.multiMethods,received:draft.multiReceived,
    towardOldDebt:draft.multiOldDebt,namedCustomer:isUuid(draft.customerId),changeStillOwed:true,saleTotal:total ?? 0});
  if (!change || change.salePaid!==Number(draft.paid)) return null;
  const cash=change.saleTenders.find(leg=>leg.method==="cash")?.saleAmount ?? 0;
  const transfer=change.saleTenders.find(leg=>leg.method==="transfer")?.saleAmount ?? 0;
  if (cash<=0 || transfer<=0) return null;
  return {crate,change,cash,transfer};
}

/** Legacy rehearsal or positively verified legacy owner route only. */
export function prepareIssuedCrateRehearsalSale(
 scope:{businessId:string;sessionOwnerId:string},requestId:string,draft:SaleDraft,
) {
  const ready=reviewedIssuedCrateDraft(draft);
  if (!ready || ready.crate.exactPriceVersion)
    throw new Error("Review the crate, split payments and change owed again.");
  return prepareConfirmedIssuedCrate(scope,requestId,draft,ready);
}

/** Candidate only. The app must obtain a matching signed writer capability
 * before using this; the legacy SQL acceptance path must not carry the quote. */
export function prepareIssuedCrateExactSale(
 scope:{businessId:string;sessionOwnerId:string},requestId:string,draft:SaleDraft,
 writerPriceVersion:ExactCheckoutPriceVersion,
) {
  const ready=reviewedIssuedCrateDraft(draft);
  if (!ready || !ready.crate.exactPriceVersion || ready.crate.exactPriceVersion!==writerPriceVersion)
    throw new Error("Checkout pricing changed. Review the crate and split payment again.");
  return prepareConfirmedIssuedCrate(scope,requestId,draft,ready,writerPriceVersion);
}

function prepareConfirmedIssuedCrate(
 scope:{businessId:string;sessionOwnerId:string},requestId:string,draft:SaleDraft,
 ready:NonNullable<ReturnType<typeof reviewedIssuedCrateDraft>>,exactPriceVersion?:ExactCheckoutPriceVersion,
) {
  if (draft.lines.some(line=>line.loosePriceMode !== undefined)) throw new Error("Separate loose-bottle pricing is unavailable with crate and change checkout.");
  // Apply only the net cash and transfer to the drinks; preserve the gross
  // receipt and the verified price version for the separate change obligation.
  const input=prepareSharedDepotSale(scope,requestId,{
    ...draft,issuedCrate:undefined,oweEmptiesKey:undefined,
    multiReceived:{...draft.multiReceived,cash:String(ready.cash)},
  },{exactPriceVersion},exactPriceVersion!==undefined);
  return {...input,emptiesSettlement:"owe-this-sale" as const,issuedCrate:ready.crate};
}


/** Recovery uses the reviewed draft's exact allocation, not current balances. */
export function expectedMixedPreviousBalancePayment(draft:SaleDraft) {
  try {
    const paid=checkedMoney(draft.paid,"drinks payment");
    const oldPaid=checkedMoney(draft.oldDebtPaid,"previous-balance payment");
    const legs=draft.paymentMode==="split" ? allocateSplitTender(paid,oldPaid,{cash:draft.splitCash,transfer:draft.splitTransfer,
      ...(draft.splitCashToSale?{cashToSale:draft.splitCashToSale}:{})}) :
      draft.paymentMode==="multi" ? allocateMultiTender(paid,oldPaid,{methods:draft.multiMethods,
        received:draft.multiReceived,towardOldDebt:draft.multiOldDebt}) : null;
    const allocation=legs && readMixedPreviousBalancePayment(legs.map(leg=>({
      method:leg.method,saleAmount:leg.saleAmount,oldDebtAmount:leg.oldDebtAmount,
    })),paid,oldPaid);
    return allocation ? {paid,oldPaid,fullTenders:allocation.fullTenders}:null;
  } catch { return null; }
}
