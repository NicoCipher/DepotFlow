export type DeliveryProduct = {
  id: string;
  name: string;
  image: string | null;
  crateTypeId: string;
  crateName: string;
  bottlesPerCrate: number;
  stock: number;
  empties: number;
  returnable: boolean;
};

export type DeliveryEntry = { productId: string; crates: string; cost: string };
export type DeliveryLine = {
  product_id: string;
  crates: number;
  cost_per_crate: number;
  crate_type_id: string;
  bottles_per_crate: number;
  expected_stock: number;
  expected_empties: number;
  expects_empties: boolean;
};
export type DeliveryReceipt = {
  id: string;
  receivedOn: string;
  total: number;
  lines: { productId: string; name: string; crates: number; costPerCrate: number; subtotal: number; returnable?: boolean }[];
};

export function positiveWhole(value: string, max: number): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const result = Number(trimmed);
  return Number.isSafeInteger(result) && result >= 1 && result <= max ? result : null;
}

export function reviewDelivery(entries: DeliveryEntry[], products: DeliveryProduct[]) {
  if (entries.length < 1 || entries.length > 50) throw new Error("Add 1 to 50 drinks to this delivery.");
  const byId = new Map(products.map(product => [product.id, product]));
  const used = new Set<string>();
  const items = entries.map(entry => {
    const product = byId.get(entry.productId);
    if (!product || used.has(product.id)) throw new Error("Choose each available drink once.");
    used.add(product.id);
    const crates = positiveWhole(entry.crates, 2147483647);
    const cost = positiveWhole(entry.cost, 999999999);
    if (crates === null || cost === null) throw new Error(`Enter the crates and cost per crate for ${product.name}.`);
    if (cost * crates > 999999999999 || product.stock + crates * product.bottlesPerCrate > 2147483647)
      throw new Error(`Check the quantity and cost for ${product.name}.`);
    return { product, crates, cost, subtotal: crates * cost };
  });
  const byCrate = new Map<string, { id: string; name: string; before: number; used: number }>();
  const lines: DeliveryLine[] = [...items].sort((a, b) =>
    a.product.crateTypeId.localeCompare(b.product.crateTypeId) || a.product.id.localeCompare(b.product.id),
  ).map(({ product, crates, cost }) => {
    let expectedEmpties = 0;
    if (product.returnable) {
      let group = byCrate.get(product.crateTypeId);
      if (!group) {
        group = { id: product.crateTypeId, name: product.crateName, before: product.empties, used: 0 };
        byCrate.set(product.crateTypeId, group);
      }
      expectedEmpties = group.before - group.used;
      if (crates > expectedEmpties) throw new Error(`Not enough matching empty crates for ${product.name}. Check the recorded empties or change the quantity.`);
      group.used += crates;
    }
    return {
      product_id: product.id, crates, cost_per_crate: cost, crate_type_id: product.crateTypeId,
      bottles_per_crate: product.bottlesPerCrate, expected_stock: product.stock, expected_empties: expectedEmpties, expects_empties: product.returnable,
    };
  });
  return {
    items, lines, empties: [...byCrate.values()],
    crates: items.filter(item => item.product.returnable).reduce((sum, item) => sum + item.crates, 0),
    packs: items.filter(item => !item.product.returnable).reduce((sum, item) => sum + item.crates, 0),
    total: items.reduce((sum, item) => sum + item.subtotal, 0),
  };
}

export function readDeliveryReceipt(value: unknown): DeliveryReceipt | null {
  if (!value || typeof value !== "object") return null;
  const r = value as DeliveryReceipt;
  if (typeof r.id !== "string" || typeof r.receivedOn !== "string" ||
      !/^\d{4}-\d\d-\d\d$/.test(r.receivedOn) || !Number.isSafeInteger(r.total) ||
      !Array.isArray(r.lines) || !r.lines.length || r.lines.length > 50 ||
      r.lines.some(l => !l || typeof l.name !== "string" || typeof l.productId !== "string" ||
        !Number.isSafeInteger(l.crates) || l.crates < 1 ||
        !Number.isSafeInteger(l.costPerCrate) || l.costPerCrate < 1 ||
        l.subtotal !== l.crates * l.costPerCrate) ||
      r.total !== r.lines.reduce((sum, l) => sum + l.subtotal, 0)) return null;
  return r;
}

export function deliveryMoney(value: number) {
  return `₦${value.toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;
}
