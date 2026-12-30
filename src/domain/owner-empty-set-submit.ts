export type Review = {
  productId: string;
  crateTypeId: string;
  bottleType: string;
  pockets: number;
  typedCrates: number;
  crateRevision: string;
  looseBottles: number;
  businessDate: string;
};

export type SaveArgs = Readonly<{
  p_business: string;
  p_request: string;
  p_product: string;
  p_crate: string;
  p_bottle: string;
  p_expected_pockets: number;
  p_expected_crates: number;
  p_crate_revision: string;
  p_expected_bottles: number;
  p_bare_seen: number;
  p_sets: number;
  p_date: string;
}>;

const uuid = (v: string) => typeof v === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const naturalInt = (v: number) => Number.isInteger(v) && v >= 0 && v <= 2_147_483_647;
const revision = (v: string) => typeof v === "string" && /^(0|[1-9][0-9]{0,18})$/.test(v) && v.padStart(19, "0") <= "9223372036854775807";

/** Capture the exact reviewed facts before the network write. Reuse on retry. */
export function prepareEmptySetSave(
  businessId: string, requestId: string, review: Review, bareSeen: number, packed: number,
): SaveArgs | null {
  if (!uuid(businessId) || !uuid(requestId) || !uuid(review.productId) || !uuid(review.crateTypeId) ||
      typeof review.bottleType !== "string" || !review.bottleType.trim() || !revision(review.crateRevision) ||
      !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(review.businessDate) ||
      ![review.pockets, review.typedCrates, review.looseBottles, bareSeen, packed].every(naturalInt) ||
      review.pockets < 1 || review.pockets > 120 || bareSeen > review.typedCrates || packed < 1 ||
      packed > 9_999 || packed > bareSeen || packed * review.pockets > review.looseBottles) return null;

  return Object.freeze({
    p_business: businessId, p_request: requestId, p_product: review.productId, p_crate: review.crateTypeId,
    p_bottle: review.bottleType, p_expected_pockets: review.pockets, p_expected_crates: review.typedCrates,
    p_crate_revision: review.crateRevision, p_expected_bottles: review.looseBottles,
    p_bare_seen: bareSeen, p_sets: packed, p_date: review.businessDate,
  });
}

/** Treat persisted/browser payloads as untrusted. Rebuild only the accepted fields. */
export function parseEmptySetSave(value: unknown): SaveArgs | null {
  if (typeof value !== "object" || value === null) return null;
  const a = value as SaveArgs;
  return prepareEmptySetSave(a.p_business, a.p_request, {
    productId: a.p_product, crateTypeId: a.p_crate, bottleType: a.p_bottle,
    pockets: a.p_expected_pockets, typedCrates: a.p_expected_crates, crateRevision: a.p_crate_revision,
    looseBottles: a.p_expected_bottles, businessDate: a.p_date,
  }, a.p_bare_seen, a.p_sets);
}

export function parseEmptySetReview(value: unknown, productId: string): Review | null {
  if (typeof value !== "object" || value === null) return null;
  const r = value as Review;
  if (r.productId !== productId || !uuid(r.productId) || !uuid(r.crateTypeId) ||
    typeof r.bottleType !== "string" || !r.bottleType.trim() || !revision(r.crateRevision) ||
    typeof r.businessDate !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(r.businessDate) ||
    ![r.pockets, r.typedCrates, r.looseBottles].every(naturalInt) || r.pockets < 1 || r.pockets > 120) return null;
  const {crateTypeId,bottleType,pockets,typedCrates,crateRevision,looseBottles,businessDate} = r;
  return {productId,crateTypeId,bottleType,pockets,typedCrates,crateRevision,looseBottles,businessDate};
}

export type Receipt = {
  requestId: string;
  businessDate: string;
  crateTypeId: string;
  bottleType: string;
  completeSetsAdded: number;
  bareCratesUsed: number;
  looseBottlesUsed: number;
  typedCratesRemaining: number;
  looseBottlesRemaining: number;
};

type SaveOutcome = { status: "saved"; receipt: Receipt } | { status: "uncertain" };
type Write = (args: SaveArgs) => Promise<unknown>;
type Check = (args: Readonly<Pick<SaveArgs, "p_business" | "p_request">>) => Promise<unknown>;

function matchingReceipt(args: SaveArgs, value: unknown): Receipt | null {
  if (typeof value !== "object" || value === null) return null;
  const r: Partial<Receipt> = value;
  const bottles = args.p_sets * args.p_expected_pockets;
  return r.requestId === args.p_request && r.businessDate === args.p_date &&
    r.crateTypeId === args.p_crate && r.bottleType === args.p_bottle &&
    r.completeSetsAdded === args.p_sets && r.bareCratesUsed === args.p_sets &&
    r.looseBottlesUsed === bottles && r.typedCratesRemaining === args.p_expected_crates - args.p_sets &&
    r.looseBottlesRemaining === args.p_expected_bottles - bottles ? r as Receipt : null;
}

export async function saveConfirmedEmptySets(args: SaveArgs, write: Write): Promise<SaveOutcome> {
  try {
    const receipt = matchingReceipt(args, await write(args));
    if (receipt) return { status: "saved", receipt };
  } catch { /* Keep the same request and confirm its status before any new save. */ }
  return { status: "uncertain" };
}

export async function checkConfirmedEmptySets(args: SaveArgs, check: Check): Promise<SaveOutcome> {
  try {
    const outcome = await check({ p_business: args.p_business, p_request: args.p_request });
    if (outcome && typeof outcome === "object" && "status" in outcome && outcome.status === "saved" && "receipt" in outcome) {
      const receipt = matchingReceipt(args, outcome.receipt);
      if (receipt) return { status: "saved", receipt };
    }
  } catch { /* A failed check makes no claim about whether the write committed. */ }
  return { status: "uncertain" };
}
