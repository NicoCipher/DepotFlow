export type CustomerMoneyPosition =
  | { state: "they-owe"; label: "They owe us"; amount: number; tone: "receivable" }
  | { state: "we-owe"; label: "We owe them"; amount: number; tone: "payable" }
  | { state: "settled"; label: "Nothing owed"; amount: 0; tone: "neutral" }
  | { state: "offsetting"; label: "Net balance: zero"; amount: 0; tone: "neutral" }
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
