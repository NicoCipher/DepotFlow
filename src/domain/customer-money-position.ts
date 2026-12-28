export type CustomerMoneyPosition =
  | { state: "they-owe"; label: "They owe us"; amount: number; tone: "receivable" }
  | { state: "we-owe"; label: "We owe them"; amount: number; tone: "payable" }
  | { state: "settled"; label: "Nothing owed"; amount: 0; tone: "neutral" }
  | { state: "offsetting"; label: "Net balance: zero"; amount: 0; tone: "neutral" }
  | { state: "gross-only"; label: "They owe us"; amount: number; tone: "neutral"; note: string }
  | { state: "unavailable"; label: "Money balance unavailable"; amount: null; tone: "neutral" };

function knownAmount(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value >= 0;
}

/** Display the net position only when both outstanding ledgers are known.
 * This never applies an offset or changes either ledger. Refundable deposits
 * and physical empties are not money balances for this calculation. */
export function customerMoneyPosition(
  customerOwes: number | null,
  depotOwes: number | null,
): CustomerMoneyPosition {
  if (!knownAmount(customerOwes) || !knownAmount(depotOwes)) {
    return {state:"unavailable",label:"Money balance unavailable",amount:null,tone:"neutral"};
  }
  if (customerOwes > depotOwes) {
    return {state:"they-owe",label:"They owe us",amount:customerOwes-depotOwes,tone:"receivable"};
  }
  if (depotOwes > customerOwes) {
    return {state:"we-owe",label:"We owe them",amount:depotOwes-customerOwes,tone:"payable"};
  }
  if (customerOwes > 0) return {state:"offsetting",label:"Net balance: zero",amount:0,tone:"neutral"};
  return {state:"settled",label:"Nothing owed",amount:0,tone:"neutral"};
}

/** Keep the independently verified payment-limit debt visible when the net
 * cannot be known. Do not infer zero change or label this gross amount as net. */
export function customerMoneyOverview(
  snapshot: { customerOwes: number; depotOwes: number | null; reviewCount: number } | null,
  verifiedDebt: number | null,
): CustomerMoneyPosition {
  const position = customerMoneyPosition(snapshot?.customerOwes ?? null, snapshot?.depotOwes ?? null);
  if (position.state !== "unavailable" || !knownAmount(verifiedDebt)) return position;
  return {state:"gross-only",label:"They owe us",amount:verifiedDebt,tone:"neutral",
    note:snapshot && snapshot.depotOwes===null && snapshot.reviewCount>0
      ? "Outstanding debt only. Net balance unavailable until change is reviewed" : "Outstanding debt only. Net balance unavailable"};
}
