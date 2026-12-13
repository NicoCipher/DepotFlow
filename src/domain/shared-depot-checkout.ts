import { packingSaveNeedsReview, readPackingSaleDraft } from "./packing-sale-draft.ts";
import { isUuid } from "./ids.ts";
import { allocateMultiTender } from "./multi-tenders.ts";
import { allocateSplitTender, MAX_TENDER_NAIRA } from "./sale-tenders.ts";
import { WALK_IN, walkInPaymentMessage } from "./walk-in-sale.ts";
import { reviewedTotal, type SaleDraft, type SaleQuantity } from "./sale-builder.ts";
import { isDrinkMethod, readSplitDrinkPayment, type DrinkMethod, type DrinkTender } from "./tenant-split-payment.ts";
import { exactDraftQuote } from "./exact-checkout-draft.ts";
import type { ExactCheckoutPriceVersion } from "./exact-checkout-review.ts";
import type { ReviewedDeposit } from "./checkout-deposit.ts";

export type ConfirmedDepotPayment = {
  /** Checked against the current ledger again at save. Required only when paying earlier debt. */
  previousBalance?: number;
  exactPricing?: boolean;
  exactPriceVersion?: ExactCheckoutPriceVersion;
  /** Only provided after the operator confirms collecting this exact quote. */
  deposit?: ReviewedDeposit & { method: DrinkMethod };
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
) {
  if (draft.packing !== undefined) throw new Error(packingSaveNeedsReview);
  const {businessId,sessionOwnerId}=scope;
  if (![businessId,sessionOwnerId,requestId].every(isUuid) || (draft.customerId !== WALK_IN && !isUuid(draft.customerId)))
    throw new Error("Choose the depot and customer again.");
  if (draft.step!=="review"||!/^\d{4}-\d{2}-\d{2}$/.test(draft.businessDate))
    throw new Error("Review the sale before recording it.");
  if (!Array.isArray(draft.lines)||draft.lines.length<1||draft.lines.length>100)
    throw new Error("Check the drinks in this sale.");
  const exact=exactPricing ? exactDraftQuote(draft.lines, undefined, confirmed?.exactPriceVersion) : undefined;
  const exactLines=new Map(exact?.lines.map(line=>[line.productId,line.mode]));
  const lines=draft.lines.map(line=>{
    const quantity = readDepotSaleQuantity(line.quantity);
    if (!isUuid(line.productId) || !quantity)
      throw new Error("Check the drink quantities.");
    if (!line.reviewExpected)
      throw new Error("Review current prices and stock before saving.");
    const {full,half,quarter,bottle,size,crate,returnable,bottleType}=line.reviewExpected;
    return {productId:line.productId,...quantity,reviewed:{full,half,quarter,bottle,size,crate,returnable,bottleType},
      ...(exact ? {mode:exactLines.get(line.productId),priceVersion:exact.priceVersion,quotedTotalKobo:exact.totalKobo} : {})};
  });
  const total=exact ? Number(exact.totalKobo)/100 : reviewedTotal(draft.lines);
  const paid=checkedMoney(draft.paid,"drinks payment");
  const paidOld=checkedMoney(draft.oldDebtPaid,"previous-balance payment");
  if (paid>total) throw new Error("Drinks payment exceeds the amount due.");

  let paymentMethod: DrinkMethod|"mixed" = "cash";
  let oldMethod: DrinkMethod|undefined;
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
    if(old.length>1)
      throw new Error("The depot writer cannot split a previous-balance payment across methods. Do not record it under one method.");
    oldMethod=old[0]?.method;
  } else throw new Error("Check the payment methods.");

  const opening=confirmed?.previousBalance;
  let previous: {opening:number;amount:number;method:DrinkMethod}|undefined;
  if (paidOld>0) {
    if (!validMoney(opening)||opening<paidOld||!oldMethod)
      throw new Error("Verify the previous balance before recording its payment.");
    previous={opening,amount:paidOld,method:oldMethod};
  }
  const deposit=confirmed?.deposit;
  if(deposit!==undefined&&(!deposit||!validMoney(deposit.amount)||deposit.amount===0||
    !Number.isSafeInteger(deposit.revision)||deposit.revision<=0||!isDrinkMethod(deposit.method)))
    throw new Error("Confirm the deposit and how it was paid.");
  if (draft.customerId === WALK_IN && (paid <= 0 || paid !== total || paidOld > 0 || deposit || draft.paymentMode !== "single"))
    throw new Error(walkInPaymentMessage);
  if(!validMoney(paid+paidOld+(deposit?.amount??0)))
    throw new Error("Total payment is too large.");
  return {
    businessId,sessionOwnerId,requestId,customerId:draft.customerId,businessDate:draft.businessDate,
    paid,paymentMethod,lines,emptiesV2:draft.emptiesV2,
    ...(tenders?{tenders}:{}),...(previous?{previous}:{}),
    ...(deposit?{deposit:{amount:deposit.amount,revision:deposit.revision,method:deposit.method}}:{}),
  };
}

export function sharedDepotReceiptPath(businessId:string,saleId:string) {
  if(!isUuid(businessId)||!isUuid(saleId)) throw new Error("The depot receipt could not be verified.");
  return `/businesses/${businessId}/sales/${saleId}/receipt`;
}

/** The packing writer cannot downgrade a selected crate to an ordinary
 * drink sale or ignore a payment field. Access is verified by the caller. */
export function prepareDisposablePackingSale(
 scope: {businessId:string;sessionOwnerId:string}, requestId:string, draft:SaleDraft,
 confirmed:ConfirmedDepotPayment,
) {
 const packing=readPackingSaleDraft(draft.packing,draft.customerId);
 if (!packing || packing==="needs_review" || confirmed?.exactPricing!==true)
   throw new Error(packingSaveNeedsReview);
 const input=prepareSharedDepotSale(scope,requestId,{...draft,packing:undefined},confirmed,true);
 if (input.previous || input.deposit || packing.ordinaryDeposit)
   throw new Error("Record ordinary deposits or previous balances separately from this carry-crate sale.");
 if (input.paymentMethod==="mixed" && !packing.deposit)
   throw new Error("Mixed drink payment here requires a confirmed carry-crate deposit.");
 return {input,selection:packing.selected,packingDeposit:packing.deposit};
}


/** The registered pilot may collect both deposits, but only the exact
 * locally frozen ordinary confirmation is forwarded beside the carry crate. */
export function prepareRegisteredPackingSale(
 scope: {businessId:string;sessionOwnerId:string}, requestId:string, draft:SaleDraft,
 confirmed:ConfirmedDepotPayment,
) {
 const packing=readPackingSaleDraft(draft.packing,draft.customerId);
 if (!packing || packing==="needs_review" || confirmed?.exactPricing!==true)
   throw new Error(packingSaveNeedsReview);
 const input=prepareSharedDepotSale(scope,requestId,{...draft,packing:undefined},confirmed,true);
 if (input.previous)
   throw new Error("Record previous balances separately from this carry-crate sale.");
 const ordinary=packing.ordinaryDeposit;
 if (Boolean(ordinary)!==Boolean(input.deposit) || (ordinary &&
     (input.deposit?.amount!==ordinary.amount || input.deposit.revision!==ordinary.revision ||
      input.deposit.method!==ordinary.method)))
   throw new Error("Confirm the separate empties deposit again.");
 if (input.paymentMethod==="mixed" && !packing.deposit)
   throw new Error("Mixed drink payment here requires a confirmed carry-crate deposit.");
 if (!validMoney(input.paid+(input.deposit?.amount??0)+(packing.deposit?.amount??0)))
   throw new Error("Total payment is too large.");
 return {input,selection:packing.selected,packingDeposit:packing.deposit,ordinaryDeposit:ordinary};
}
