/** Boundary for versioned checkout amounts. Arithmetic uses integer kobo;
 * decimal strings are safe in storage and across Server Actions. */
export const MAX_CHECKOUT_KOBO = BigInt("214748364700");
const ko = BigInt(100);

export function nairaInputToKobo(value: string): bigint {
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error("Enter a naira amount with no more than two decimal places.");
  const kobo = BigInt(match[1]) * ko + BigInt((match[2] ?? "").padEnd(2, "0"));
  if (kobo > MAX_CHECKOUT_KOBO) throw new Error("That amount is too large.");
  return kobo;
}

export function readCheckoutKobo(value: unknown): bigint {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,11})$/.test(value))
    throw new Error("Check the amount in kobo.");
  const kobo = BigInt(value);
  if (kobo > MAX_CHECKOUT_KOBO) throw new Error("That amount is too large.");
  return kobo;
}

export function checkoutKoboToNaira(kobo: bigint): string {
  if (kobo < BigInt(0) || kobo > MAX_CHECKOUT_KOBO) throw new Error("Check the amount in kobo.");
  const fraction = kobo % ko;
  return `${kobo / ko}${fraction ? "." + String(fraction).padStart(2, "0") : ""}`;
}

export function formatCheckoutKobo(kobo: bigint): string {
  const [whole, fraction] = checkoutKoboToNaira(kobo).split(".");
  return `₦${BigInt(whole).toLocaleString("en-NG")}${fraction ? "." + fraction : ""}`;
}
