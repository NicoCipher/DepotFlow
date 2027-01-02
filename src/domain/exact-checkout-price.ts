/**
 * Exact rational kobo for checkout quotes. Keep divisors until the sale total
 * is known so a unit rate such as ₦10,300 / 12 never gets rounded per bottle.
 */
export type ExactKobo = Readonly<{ numerator: bigint; denominator: bigint }>;
type Fraction = 0 | 1 | 2 | 3;
type Eighths = 0 | 1 | 3 | 5 | 7;
type ExactQuantity = { crates: number; fraction: Fraction; eighths?: Eighths; bottles: number };
type PriceInputs = {
  bottles_per_crate: number;
  full_crate_price: number | null;
  half_crate_price: number | null;
  quarter_crate_price: number | null;
  bottle_price: number | null;
};

function count(value: number, label: string): bigint {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Check ${label}.`);
  return BigInt(value);
}

function price(value: number | null, label: string): bigint {
  if (value === null) throw new Error(`${label} is not set.`);
  return count(value, label) * BigInt(100);
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== BigInt(0)) [a, b] = [b, a % b];
  return a;
}

function rational(numerator: bigint, denominator = BigInt(1)): ExactKobo {
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

function add(a: ExactKobo, b: ExactKobo): ExactKobo {
  const g = gcd(a.denominator, b.denominator);
  return rational(a.numerator * (b.denominator / g) + b.numerator * (a.denominator / g),
    (a.denominator / g) * b.denominator);
}

export function quoteExactCheckoutLine(
  product: PriceInputs, q: ExactQuantity, mode: "wholesale" | "retail", loosePriceMode?: "retail",
): ExactKobo {
  const crates = count(q.crates, "whole crates");
  const bottles = count(q.bottles, "bottles");
  const pack = count(product.bottles_per_crate, "bottles per crate");
  const eighths = q.eighths ?? 0;
  if (!pack || ![0, 1, 2, 3].includes(q.fraction) || ![0, 1, 3, 5, 7].includes(eighths) ||
    (eighths !== 0 && (q.fraction !== 0 || pack !== BigInt(24))) ||
    (pack * BigInt(q.fraction)) % BigInt(4) !== BigInt(0) ||
    (crates === BigInt(0) && bottles === BigInt(0) && q.fraction === 0 && eighths === 0)) {
    throw new Error("Choose a valid drink quantity.");
  }
  if (loosePriceMode !== undefined && (
    loosePriceMode !== "retail" || mode !== "wholesale" || crates === BigInt(0) ||
    bottles === BigInt(0) || q.fraction !== 0 || eighths !== 0
  )) throw new Error("Choose whole crates and loose retail bottles.");
  if (mode === "retail") {
    if (crates > BigInt(0) || q.fraction || eighths) throw new Error("Retail uses bottles only.");
    return rational(price(product.bottle_price, "Retail bottle price") * bottles);
  }
  const full = () => price(product.full_crate_price, "Crate price");
  let result = rational(crates ? crates * full() : BigInt(0));
  if (eighths) result = add(result, rational(BigInt(eighths) * full(), BigInt(8)));
  if (q.fraction >= 2) result = add(result, product.half_crate_price === null
    ? rational(full(), BigInt(2)) : rational(price(product.half_crate_price, "Half-crate price")));
  if (q.fraction % 2) result = add(result, product.quarter_crate_price === null
    ? rational(full(), BigInt(4)) : rational(price(product.quarter_crate_price, "Quarter-crate price")));
  if (bottles) result = add(result, loosePriceMode === "retail"
    ? rational(bottles * price(product.bottle_price, "Retail bottle price"))
    : rational(bottles * full(), pack));
  return result;
}

/** Keep receipt item prices in kobo, and show the difference to the actual
 * charge rounded up to a multiple of ₦10 as a separate adjustment, never hidden in the items. */
export function settleExactCheckoutQuote(lines: readonly ExactKobo[]) {
  const exact = lines.reduce(add, rational(BigInt(0)));
  const two = BigInt(2);
  const tenNaira = BigInt(1000);
  const subtotalKobo = (exact.numerator * two + exact.denominator) / (exact.denominator * two);
  const incrementDenominator = exact.denominator * tenNaira;
  const totalKobo = ((exact.numerator + incrementDenominator - BigInt(1)) /
    incrementDenominator) * tenNaira;
  const lineKobo = lines.map(q => q.numerator / q.denominator);
  const floorSum = lineKobo.reduce((a, b) => a + b, BigInt(0));
  const remainderOrder = lines.map((q, index) => ({
    index, numerator: q.numerator % q.denominator, denominator: q.denominator,
  })).sort((a, b) => {
    const diff = b.numerator * a.denominator - a.numerator * b.denominator;
    return diff > BigInt(0) ? 1 : diff < BigInt(0) ? -1 : a.index - b.index;
  });
  for (let n = 0; n < Number(subtotalKobo - floorSum); n++) lineKobo[remainderOrder[n].index]++;
  return { totalKobo, subtotalKobo, roundingKobo: totalKobo - subtotalKobo, lineKobo };
}

/** Round the exact price of each complete drink line once, not its unit rate.
 * The charged line amounts reconcile directly, without a basket adjustment. */
export function settlePerLineCheckoutQuote(lines: readonly ExactKobo[], incrementNaira: 5 | 10 = 10) {
  const incrementKobo = BigInt(incrementNaira * 100);
  const lineKobo = lines.map(({ numerator, denominator }) => {
    const step = denominator * incrementKobo;
    return ((numerator + step - BigInt(1)) / step) * incrementKobo;
  });
  const totalKobo = lineKobo.reduce((sum, amount) => sum + amount, BigInt(0));
  return { totalKobo, subtotalKobo: totalKobo, roundingKobo: BigInt(0), lineKobo };
}
