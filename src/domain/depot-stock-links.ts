export function depotStockLinks(base: string) {
  return {
    purchase: `${base}/stock/receive`,
    receiveEmpties: `${base}/customers?task=receive-empties`,
    sellingPrices: `${base}/prices/manage`,
    pendingPrices: `${base}/prices/manage?pending=1`,
    recordPayment: `${base}/customers?task=record-payment`,
    customerAccounts: `${base}/customers`,
  };
}

export function depotHomeActionTargets(base: string, access: { canReceive: boolean; canPay: boolean; canIntake: boolean; firstPriceCount: number }) {
  const links = depotStockLinks(base);
  return {
    receive: access.canReceive ? { href: links.purchase, title:"Purchase", icon:"purchase" as const, note:"Record a purchase" } : { title:"Purchase", icon:"purchase" as const, reason:"Purchases aren’t available yet" },
    payment: access.canPay ? { href: links.recordPayment, note:"Choose who paid" } : { reason:"Payments aren’t available yet" },
    count: { href: access.firstPriceCount > 0 ? links.pendingPrices : links.sellingPrices, title:"Selling price",
      icon:"tag" as const, note:access.firstPriceCount > 0 ? "Price drinks that need it" : "Open the price list" },
    empties: access.canIntake ? { title:"Return empties", icon:"empties-return" as const, href: links.receiveEmpties, note:"Record crates and bottles brought back" }
      : { title:"Return empties", icon:"empties-return" as const, reason:"Recording returns isn’t available yet" },
  };
}
