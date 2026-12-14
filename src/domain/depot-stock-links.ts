export function depotStockLinks(base: string) {
  return {
    purchase: `${base}/stock/receive`,
    receiveEmpties: `${base}/customers?task=receive-empties`,
    drinkCounts: `${base}/stock#stock-drinks`,
    customerAccounts: `${base}/customers`,
  };
}

export function depotHomeActionTargets(base: string, access: { canReceive: boolean; canPay: boolean; canIntake: boolean }) {
  const links = depotStockLinks(base);
  return {
    receive: access.canReceive ? { href: links.purchase, title:"Purchase", note:"Record a purchase" } : { title:"Purchase", reason:"Purchases aren’t available yet" },
    payment: access.canPay ? { href: links.customerAccounts, note:"Open a customer account" } : { reason:"Payments aren’t available yet" },
    count: { href: links.drinkCounts, note:"Review saved counts in Stock" },
    empties: access.canIntake ? { href: links.receiveEmpties, note:"Record crates and bottles brought back" }
      : { reason:"Recording returns isn’t available yet" },
  };
}
