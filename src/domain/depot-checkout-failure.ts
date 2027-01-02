/** Known transaction rejections can be explained, but the caller must still
 * close the original request under the writer lock before unlocking a draft. */
export function knownDepotCheckoutRejection(
  code: string | undefined,
  message: string | undefined,
  issuedCrate: boolean,
  mixedPreviousBalance = false,
): { reason: string; message: string } | undefined {
  if (issuedCrate && code === "42501" &&
      message === "Only the verified active legacy owner may change shop records") {
    return {
      reason: "crate_balance_write_blocked",
      message: "DepotFlow couldn’t update the customer’s crate balance. Keep this draft and contact support before trying again.",
    };
  }
  if (issuedCrate && code === "40001" &&
      (message === "Empty crate stock changed. Review the sale again." ||
       message === "Empty crate stock changed." ||
       message === "Customer crate balance changed.")) {
    return {
      reason: "crate_balance_changed",
      message: "Crate stock or the customer’s crate balance changed. Review the empties before trying again.",
    };
  }
  if (mixedPreviousBalance && code === "PT409" && message === "Previous balance changed. Review this sale again.") {
    return { reason: "previous_balance_changed", message: "The customer's previous balance changed. Review the sale again." };
  }
  return undefined;
}

/** An absent receipt is not evidence that the original request cannot save. */
export function issuedCheckoutMissingStatus(data: unknown): "closed" | "unknown" | undefined {
  if (!data || typeof data !== "object" || Array.isArray(data) || !("status" in data)) return undefined;
  if ("saleId" in data && data.saleId != null) return undefined;
  return data.status === "closed" || data.status === "unknown" ? data.status : undefined;
}
