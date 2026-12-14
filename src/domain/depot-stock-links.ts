export function depotStockLinks(base: string) {
  return {
    purchase: `${base}/stock/receive`,
    receiveEmpties: `${base}/customers?task=receive-empties`,
  };
}

export function depotHomeStockActions(base: string, access: { canReceive: boolean; canIntake: boolean }) {
  const links = depotStockLinks(base);
  const actions: { id: "purchase" | "empties"; href: string; title: string; note: string }[] = [];
  if (access.canReceive) actions.push({ id: "purchase", href: links.purchase, title: "Record purchase", note: "Drinks that came in" });
  if (access.canIntake) actions.push({ id: "empties", href: links.receiveEmpties, title: "Record returned crates", note: "Crates and bottles brought back" });
  return actions;
}
