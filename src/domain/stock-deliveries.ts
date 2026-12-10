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
  bottleType?: string | null;
  emptyBottles?: number;
};

export type DeliveryEntry = { productId: string; crates: string; cost: string; loose?: number; outCrates?: string; outBottles?: string };
export type DeliveryLine = {
  product_id: string;
  crates: number;
  cost_per_crate: number;
  loose_bottles?: number;
  extra_crates_out?: number;
  empty_bottles_out?: number;
  expected_empty_bottles?: number;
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
  lines: { productId: string; name: string; crates: number; costPerCrate: number; subtotal: number; looseBottles?: number; extraCratesOut?: number; emptyBottlesOut?: number; bottlesPerCrate?: number; returnable?: boolean }[];
};

export function positiveWhole(value: string, max: number): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const result = Number(trimmed);
  return Number.isSafeInteger(result) && result >= 1 && result <= max ? result : null;
}

export function purchaseLineCost(crates: number, loose: number, perCrate: number, cost: number) {
  return (crates * cost * 100 + Math.round(loose * cost * 100 / perCrate)) / 100;
}

export function purchaseCount(crates: string, loose: number, product: DeliveryProduct) {
  const whole = crates === "" || /^0+$/.test(crates) ? 0 : positiveWhole(crates, 2147483647);
  if (whole === null || !Number.isSafeInteger(loose) || loose < 0 || loose >= product.bottlesPerCrate ||
      (!product.returnable && loose > 0) || whole + loose === 0) return null;
  return whole;
}

export function purchaseQuantity(crates: number, loose: number, perCrate: number, returnable = true) {
  const units = returnable ? "crate" : "pack";
  const whole = crates ? `${crates} ${units}${crates === 1 ? "" : "s"}` : "";
  if (!loose) return whole;
  const fraction = loose * 4 / perCrate;
  const label = fraction === 1 ? "¼" : fraction === 2 ? "½" : fraction === 3 ? "¾" : null;
  if (label) return `${crates ? `${crates} + ` : ""}${label} crate`;
  return [whole, `${loose} ${loose === 1 ? "bottle" : "bottles"}`].filter(Boolean).join(" + ");
}

export function emptyOutCount(value = "") {
  return value === "" || /^0+$/.test(value) ? 0 : positiveWhole(value, 2147483647);
}

export function reviewDelivery(entries: DeliveryEntry[], products: DeliveryProduct[]) {
  if (entries.length < 1 || entries.length > 50) throw new Error("Add 1 to 50 drinks to this delivery.");
  const byId = new Map(products.map(product => [product.id, product]));
  const used = new Set<string>();
  const items = entries.map(entry => {
    const product = byId.get(entry.productId);
    if (!product || used.has(product.id)) throw new Error("Choose each available drink once.");
    used.add(product.id);
    const loose = entry.loose ?? 0;
    const crates = purchaseCount(entry.crates, loose, product);
    const cost = positiveWhole(entry.cost, 999999999);
    if (crates === null || cost === null) throw new Error(`Enter the crates and cost per crate for ${product.name}.`);
    const subtotal = purchaseLineCost(crates, loose, product.bottlesPerCrate, cost);
    if (subtotal > 999999999999 || product.stock + crates * product.bottlesPerCrate + loose > 2147483647)
      throw new Error(`Check the quantity and cost for ${product.name}.`);
    const outCrates = emptyOutCount(entry.outCrates);
    const outBottles = emptyOutCount(entry.outBottles);
    if (outCrates === null || outBottles === null || (!loose && (outCrates || outBottles)))
      throw new Error(`Check what went out for ${product.name}.`);
    return { product, crates, loose, cost, subtotal, outCrates, outBottles };
  });
  const byCrate = new Map<string, { id: string; name: string; before: number; used: number }>();
  const byBottle = new Map<string, number>();
  const lines: DeliveryLine[] = [...items].sort((a, b) =>
    a.product.crateTypeId.localeCompare(b.product.crateTypeId) || a.product.id.localeCompare(b.product.id),
  ).map(({ product, crates, loose, cost, outCrates, outBottles }) => {
    let expectedEmpties = 0;
    if (product.returnable && crates + outCrates > 0) {
      let group = byCrate.get(product.crateTypeId);
      if (!group) {
        group = { id: product.crateTypeId, name: product.crateName, before: product.empties, used: 0 };
        byCrate.set(product.crateTypeId, group);
      }
      expectedEmpties = group.before - group.used;
      if (crates + outCrates > expectedEmpties) throw new Error(`Not enough matching empty crates for ${product.name}. Check the recorded empties or change the quantity.`);
      group.used += crates + outCrates;
    }
    let expectedEmptyBottles = 0;
    if (outBottles > 0) {
      const type = product.bottleType;
      expectedEmptyBottles = type ? (byBottle.get(type) ?? product.emptyBottles ?? 0) : 0;
      if (!type || outBottles > expectedEmptyBottles) throw new Error(`Not enough matching empty bottles for ${product.name}.`);
      byBottle.set(type, expectedEmptyBottles - outBottles);
    }
    return {
      product_id: product.id, crates, ...(loose ? { loose_bottles: loose, extra_crates_out: outCrates,
        empty_bottles_out: outBottles, expected_empty_bottles: expectedEmptyBottles } : {}), cost_per_crate: cost, crate_type_id: product.crateTypeId,
      bottles_per_crate: product.bottlesPerCrate, expected_stock: product.stock, expected_empties: expectedEmpties, expects_empties: product.returnable,
    };
  });
  return {
    items, lines, empties: [...byCrate.values()],
    crates: items.filter(item => item.product.returnable).reduce((sum, item) => sum + item.crates, 0),
    packs: items.filter(item => !item.product.returnable).reduce((sum, item) => sum + item.crates, 0),
    bottlesOut: items.reduce((sum, item) => sum + item.outBottles, 0),
    cratesOut: [...byCrate.values()].reduce((sum, item) => sum + item.used, 0),
    loose: items.reduce((sum, item) => sum + item.loose, 0),
    total: items.reduce((sum, item) => sum + Math.round(item.subtotal * 100), 0) / 100,
  };
}

export function readDeliveryReceipt(value: unknown): DeliveryReceipt | null {
  if (!value || typeof value !== "object") return null;
  const r = value as DeliveryReceipt;
  if (typeof r.id !== "string" || typeof r.receivedOn !== "string" ||
      !/^\d{4}-\d\d-\d\d$/.test(r.receivedOn) || !Number.isFinite(r.total) ||
      !Array.isArray(r.lines) || !r.lines.length || r.lines.length > 50 ||
      r.lines.some(l => !l || typeof l.name !== "string" || typeof l.productId !== "string" ||
        !Number.isSafeInteger(l.crates) || l.crates < 0 ||
        !Number.isSafeInteger(l.looseBottles ?? 0) || (l.looseBottles ?? 0) < 0 ||
        (l.looseBottles ? !l.bottlesPerCrate || l.looseBottles >= l.bottlesPerCrate || l.returnable !== true : l.crates < 1) ||
        !Number.isSafeInteger(l.costPerCrate) || l.costPerCrate < 1 ||
        l.subtotal !== purchaseLineCost(l.crates, l.looseBottles ?? 0, l.bottlesPerCrate ?? 1, l.costPerCrate)) ||
      r.total !== r.lines.reduce((sum, l) => sum + Math.round(l.subtotal * 100), 0) / 100) return null;
  return r;
}

export type DeliveryAttempt = { requestId: string; receivedOn: string; receipt: DeliveryReceipt | null; matches: boolean };
export function readDeliveryAttempt(value: unknown): DeliveryAttempt | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Partial<DeliveryAttempt>;
  if (typeof r.requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(r.requestId) ||
      typeof r.receivedOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.receivedOn) ||
      typeof r.matches !== "boolean") return null;
  const receipt = r.receipt === null ? null : readDeliveryReceipt(r.receipt);
  if (r.receipt !== null && (!receipt || receipt.id !== r.requestId || receipt.receivedOn !== r.receivedOn)) return null;
  return { requestId: r.requestId, receivedOn: r.receivedOn, receipt, matches: r.matches };
}

export function deliveryMoney(value: number) {
  return `₦${value.toLocaleString("en-NG", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`;
}
