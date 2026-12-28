import { isBlockedRetailDrink } from "./checkout-retail-reminder.ts";
import { saleProductSetupIssue, type SaleProduct } from "./sale-builder.ts";

type RetailReadiness = Pick<SaleProduct, "id" | "bottles_per_crate" |
  "bottles_returnable" | "bottle_type" | "bottle_price" | "crate_type" | "available">;

export function depotMissingRetailPriceIds(drinks: readonly RetailReadiness[]): string[] {
  return drinks.filter(drink => Number.isSafeInteger(drink.available) && (drink.available ?? 0) > 0 &&
    isBlockedRetailDrink("retail", drink.bottle_price, saleProductSetupIssue(drink))).map(drink => drink.id);
}
