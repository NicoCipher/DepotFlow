import { nairaInputToKobo, readCheckoutKobo } from "./checkout-kobo.ts";
import { EXACT_CHECKOUT_PRICE_VERSION, LEGACY_BASKET_PRICE_VERSION } from "./exact-checkout-review.ts";

/** Accept only server-issued versioned evidence that reconciles all item rows.
 * A displayed subtotal can be an exact multiple while the true basket was
 * just above it, so a full ₦10 adjustment is possible in that narrow case. */
export function readReceiptRounding(raw: unknown, values: readonly unknown[], total: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      !Number.isSafeInteger(total) || values.length < 1 || values.length > 100) return null;
  const proof = raw as Record<string, unknown>;
  const perLine = proof.version === EXACT_CHECKOUT_PRICE_VERSION;
  if (!perLine && proof.version !== LEGACY_BASKET_PRICE_VERSION) return null;
  try {
    const subtotal = readCheckoutKobo(proof.subtotalKobo);
    const rounding = readCheckoutKobo(proof.roundingKobo);
    const charge = nairaInputToKobo(String(total));
    if (charge % BigInt(1000) !== BigInt(0) || rounding > (perLine ? BigInt(0) : BigInt(1000)) || subtotal + rounding !== charge)
      return null;
    let sum = BigInt(0);
    for (const value of values) {
      if (typeof value !== "number") return null;
      const line = nairaInputToKobo(String(value));
      if (perLine && line % BigInt(1000) !== BigInt(0)) return null;
      sum += line;
    }
    if (sum !== subtotal) return null;
    return { adjustmentKobo: Number(rounding) };
  } catch {
    return null;
  }
}
