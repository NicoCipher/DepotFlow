export const drinkMethods = ["cash", "transfer", "pos"] as const;
export type DrinkMethod = (typeof drinkMethods)[number];
export type DrinkTender = { method: DrinkMethod; amount: number };
const MAX_NAIRA = 2147483647;
export function isDrinkMethod(x: unknown): x is DrinkMethod {
  return x === "cash" || x === "transfer" || x === "pos";
}

export function readSplitDrinkPayment(value: unknown, paid: number): DrinkTender[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > 3 ||
      !Number.isSafeInteger(paid) || paid <= 0 || paid > MAX_NAIRA) return null;
  const rows: DrinkTender[] = [];
  const methods = new Set<DrinkMethod>();
  for (const item of value) {
    if (!item || typeof item !== "object" || Object.keys(item).length !== 2 ||
        !isDrinkMethod(item.method) || methods.has(item.method) ||
        !Number.isSafeInteger(item.amount) || item.amount <= 0 || item.amount > MAX_NAIRA) return null;
    methods.add(item.method);
    rows.push({ method:item.method, amount:item.amount });
  }
  return rows.reduce((sum, row) => sum + row.amount, 0) === paid
    ? rows.sort((a,b) => a.method < b.method ? -1 : a.method === b.method ? 0 : 1)
    : null;
}

export function splitDrinkInputs(input: Record<DrinkMethod,string>, drinksTotal: number) {
  const parts: DrinkTender[] = [];
  for (const method of drinkMethods) {
    if (!input[method].trim()) continue;
    const value = input[method].trim();
    if (!/^[1-9]\d{0,9}$/.test(value)) return null;
    parts.push({method, amount:Number(value)});
  }
  const paid = parts.reduce((sum, row) => sum + row.amount, 0);
  const tenders = paid <= drinksTotal ? readSplitDrinkPayment(parts,paid) : null;
  return tenders ? { paid,tenders } : null;
}
