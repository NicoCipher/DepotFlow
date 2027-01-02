import type { DraftLine, SaleProduct, SaleQuantity } from "./sale-builder.ts";
import { reviewExactCheckout, EXACT_CHECKOUT_PRICE_VERSION, FIVE_NAIRA_PRICE_VERSION, settleCheckoutQuoteForVersion, type ExactCheckoutPriceVersion } from "./exact-checkout-review.ts";
import { quoteExactCheckoutLine } from "./exact-checkout-price.ts";
import { toBottles, validateStock } from "./quantity.ts";

export type CheckoutPriceMode = "wholesale" | "retail";

export function exactDraftQuote(lines: readonly DraftLine[], catalogue?: readonly SaleProduct[], version: ExactCheckoutPriceVersion = EXACT_CHECKOUT_PRICE_VERSION) {
  const selections = lines.map(({ productId, quantity, priceMode, loosePriceMode }) => {
    if (priceMode !== "wholesale" && priceMode !== "retail")
      throw new Error("Reopen each drink and confirm Wholesale or Retail before reviewing this sale.");
    return { productId, quantity, mode:priceMode, ...(loosePriceMode !== undefined ? {loosePriceMode} : {}) };
  });
  const products = catalogue ?? lines.map(({productId,reviewExpected:e}) => {
    if (!e) throw new Error("Review current prices and stock before saving.");
    return {
      id:productId,name:"Drink",size:null,image_url:null,bottles_per_crate:e.size,
      full_crate_price:e.full,half_crate_price:e.half,quarter_crate_price:e.quarter,bottle_price:e.bottle,
      available:e.stock,crate_type_id:e.crate,bottles_returnable:e.returnable,bottle_type:e.bottleType,
      crate_type:{name:"Verified crate",is_legacy:false,pocket_count:e.size,empty_family:"Reviewed"},
    };
  });
  return reviewExactCheckout(selections,products,version);
}

export function exactQuantityPreview(product: SaleProduct, quantity: SaleQuantity, mode: CheckoutPriceMode, version: ExactCheckoutPriceVersion = EXACT_CHECKOUT_PRICE_VERSION, loosePriceMode?: "retail") {
  if (loosePriceMode !== undefined && version !== FIVE_NAIRA_PRICE_VERSION) throw new Error("This checkout does not support a separate loose-bottle price.");
  const quote=settleCheckoutQuoteForVersion([quoteExactCheckoutLine(product,quantity,mode,loosePriceMode)],version);
  const size=product.bottles_per_crate;
  const totalBottles=toBottles(quantity.crates+(quantity.eighths?quantity.eighths/8:quantity.fraction/4),size,quantity.bottles);
  if(product.available===null) throw new Error("Stock has not been counted for this drink yet.");
  const result=validateStock(totalBottles,product.available);
  if(!result.valid) throw new Error(result.message);
  return {totalBottles,lineTotal:Number(quote.subtotalKobo)/100};
}
