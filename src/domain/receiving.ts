import { isSessionExpiredCode } from "./save-errors.ts";
export type ReceivingSnapshot = {
  stock: number;
  empties: number;
  bottlesPerCrate: number;
  crateType: string;
  crateDescription?: string;
  crateTypeId: string;
};
export type ReceivingState = {
  crates: string;
  businessDate: string;
  message?: string;
  field?: "crates" | "businessDate";
  review?: ReceivingSnapshot & {
    crates: number;
    businessDate: string;
    stockAfter: number;
    emptiesAfter: number;
  };
};
export function receivingSaveError(code?: string, message?: string) {
  if (isSessionExpiredCode(code))
    return { message: "Your session has expired. Sign in again and check stock history before receiving more stock.", retryable: false };
  if (code === "22023") {
    const known: Record<string, string> = {
      "Stock or product details changed. Review again.": "Stock or empty crates changed. Go back and review the latest amounts.",
      "Not enough empty crates of this type.": "There are not enough matching empty crates. Go back and check the available amount.",
      "This receiving form has already been used.": "This form may have saved a different receipt. Check stock history before trying again.",
      "This stock form has already been used.": "This form may have saved another stock change. Check stock history before trying again.",
      "Product not found.": "This product is no longer available. Choose another product.",
      "This drink was removed from the shop; restore it before receiving stock": "This drink was removed from your shop. Restore it before receiving new stock.",
      "That would exceed the stock limit.": "Receiving these crates would exceed the stock limit. Change the amount and review again.",
      "Enter a positive whole number of crates.": "Enter a positive whole number of crates and review again.",
      "Choose a valid business date.": "Choose a valid business date and review again.",
    };
    if (message && known[message]) return { message: known[message], retryable: false };
  }
  return { message: "Could not confirm whether stock was received. Retry these exact details; they will not be saved twice.", retryable: true };
}
export type BusinessReceivingSaveState =
  | { outcome: "idle" | "rejected" | "unconfirmed"; message: string; signIn?: boolean }
  | { outcome: "saved"; message: string; stockAfter: number; emptiesAfter: number };

export function unconfirmedBusinessReceiving(signIn = false): BusinessReceivingSaveState {
  return {
    outcome: "unconfirmed",
    signIn,
    message: signIn
      ? "Could not confirm this receipt. Sign in again as the same owner in a new tab, then retry this exact receipt."
      : "Could not confirm this receipt. Retry this exact receipt in this tab; it will not be saved twice.",
  };
}

export function businessReceivingSaveError(code?: string, message?: string): BusinessReceivingSaveState {
  // The tenant RPC has its own wording. Only these explicit atomic rejections
  // permit a fresh review; a reused identifier and unknown errors do not.
  if (code === "22023") {
    const rejected = {
      "Stock or empty crate counts changed. Review again.": "Stock or empty crates changed. Go back and review the latest amounts.",
      "Empty crate stock changed. Review again.": "Stock or empty crates changed. Go back and review the latest amounts.",
      "Product stock changed. Review again.": "Stock or empty crates changed. Go back and review the latest amounts.",
      "Drink or exact crate details changed. Review again.": "Drink or crate details changed. Go back and review the latest amounts.",
      "Not enough empty crates of this exact type": "There are not enough matching empty crates. Go back and check the available amount.",
      "That would exceed the stock limit": "Receiving these crates would exceed the stock limit. Change the amount and review again.",
      "Drink is no longer available": "This drink is no longer available. Return to stock and choose another drink.",
    } as const;
    if (message && Object.hasOwn(rejected, message)) {
      return { outcome: "rejected", message: rejected[message as keyof typeof rejected] };
    }
  }
  // 42501 can mean the receiving gate or ownership changed, not necessarily
  // an expired session. Do not promise a confirmed outcome or new request.
  return unconfirmedBusinessReceiving(code === "PGRST301" || code === "401");
}

export function keepBusinessReceivingUncertainty(
  previous: BusinessReceivingSaveState,
  current: BusinessReceivingSaveState,
): BusinessReceivingSaveState {
  // A rejection on the retry does not necessarily settle an ambiguous first
  // delivery. Only the exact receipt response unlocks the original review.
  return previous.outcome === "unconfirmed" && current.outcome === "rejected"
    ? unconfirmedBusinessReceiving(current.signIn)
    : current;
}

export function receivingPreview(raw: string, snapshot: ReceivingSnapshot) {
  const crates = Number(raw.trim());
  if (
    !/^\d+$/.test(raw.trim()) ||
    !Number.isSafeInteger(crates) ||
    crates <= 0 ||
    crates > 2147483647
  ) {
    throw new Error("Enter a positive whole number of crates.");
  }
  if (
    ![snapshot.stock, snapshot.empties].every(
      (value) => Number.isSafeInteger(value) && value >= 0,
    ) ||
    !Number.isSafeInteger(snapshot.bottlesPerCrate) ||
    snapshot.bottlesPerCrate <= 0
  )
    throw new Error("Stock details are not valid.");
  if (crates > snapshot.empties)
    throw new Error("Not enough empty crates of this type.");
  const stockAfter = snapshot.stock + crates * snapshot.bottlesPerCrate;
  if (!Number.isSafeInteger(stockAfter) || stockAfter > 2147483647)
    throw new Error("That would exceed the stock limit.");
  return {
    ...snapshot,
    crates,
    stockAfter,
    emptiesAfter: snapshot.empties - crates,
  };
}
