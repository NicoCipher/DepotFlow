import { validateBusinessDate } from "./stock-count.ts";

export function emptyCrateQuantity(quantity: number | null): string {
  if (quantity === null) return "Not recorded";
  if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 2147483647)
    throw new Error("Empty crate count is not valid.");
  return `${quantity} ${quantity === 1 ? "crate" : "crates"}`;
}
export function emptyCrateCountPreview(
  raw: string,
  businessDate: string,
  previousQuantity: number | null,
) {
  const quantity = Number(raw.trim());
  if (
    !/^\d+$/.test(raw.trim()) ||
    !Number.isSafeInteger(quantity) ||
    quantity < 0 ||
    quantity > 2147483647
  )
    throw new Error("Enter a whole number of crates, zero or more.");
  validateBusinessDate(businessDate);
  emptyCrateQuantity(previousQuantity);
  return { quantity, businessDate, previousQuantity };
}
export type EmptyCrateCountState = {
  quantity: string;
  businessDate: string;
  message?: string;
  field?: "quantity" | "businessDate";
  review?: ReturnType<typeof emptyCrateCountPreview>;
};
export type EmptyCrateSaveState = {
  message: string;
  retryable?: boolean;
  checkHistory?: boolean;
  accessDenied?: boolean;
};

export function emptyCrateHistoryPath(businessDate: string) {
  return `/activity?${new URLSearchParams({ type: "empties", from: businessDate, to: businessDate })}`;
}

const deniedAccess = (code?: string) => code === "42501" || code === "403";

export function emptyCrateAccessIssue(session: {
  user: unknown;
  allowed: boolean;
  authError: { name: string; code?: string; status?: number } | null;
  ownerError: { code: string } | null;
}): "session" | "denied" | "unverified" | null {
  const { user, allowed, authError, ownerError } = session;
  if (user) {
    if (allowed) return null;
    return !ownerError || deniedAccess(ownerError.code) ? "denied" : "unverified";
  }
  if (!authError || authError.name === "AuthSessionMissingError" || authError.status === 401 ||
      ["session_not_found", "session_expired", "refresh_token_not_found", "refresh_token_already_used", "bad_jwt"]
        .includes(authError.code ?? "")) return "session";
  return "unverified";
}

export function emptyCrateSaveError(code?: string, message?: string): EmptyCrateSaveState {
  if (deniedAccess(code))
    return {
      message: "This account does not have permission to save empty crate counts. Before starting another count, ask the shop owner to check empty crate history.",
      retryable: false,
      accessDenied: true,
    };
  if (code === "PGRST301" || code === "401")
    return {
      message: "Your session has expired. Keep this count tab open. Sign in in a new tab, then come back and retry the same count.",
      retryable: true,
      checkHistory: true,
    };
  if (code === "22023") {
    if (message === "This count form has already been used.")
      return {
        message: "This form may have saved a different count. Check empty crate history before starting another count.",
        retryable: false,
        checkHistory: true,
      };
    const known: Record<string, string> = {
      "Empty crates changed. Review the count again.": "Empty crates changed since your review. Go back and review the latest count.",
      "Choose an existing crate type.": "This crate type is no longer available. Choose another crate type.",
      "Enter a whole number of crates, zero or more.": "Enter a whole number of crates, zero or more, then review again.",
      "Choose a valid business date.": "Choose a valid business date and review again.",
    };
    if (message && Object.hasOwn(known, message)) return { message: known[message], retryable: false };
  }
  return {
    message: "Could not confirm whether this count saved. Keep this tab open and retry the same count. If you already refreshed or closed it, check empty crate history before counting again.",
    retryable: true,
    checkHistory: true,
  };
}
