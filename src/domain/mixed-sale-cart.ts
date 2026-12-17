import { putSaleLine, type DraftLine, type SaleProduct } from "./sale-builder.ts";
import {
  confirmedSaleLineMode,
  saleLinePricingIssue,
  type SaleSellingMode,
} from "./sale-pricing-choice.ts";

/** Candidate cart identities. Product ID still identifies physical stock. */
export type MixedCartLineRef = { productId: string; mode: SaleSellingMode | "unconfirmed" };
export const mixedCartLineRef = (line: DraftLine): MixedCartLineRef => ({
  productId: line.productId,
  mode: confirmedSaleLineMode(line) ?? "unconfirmed",
});

function uniqueLineIndex(lines: readonly DraftLine[], ref: MixedCartLineRef): number {
  let found = -1;
  for (const [index, line] of lines.entries()) {
    const key = mixedCartLineRef(line);
    if (key.productId !== ref.productId || key.mode !== ref.mode) continue;
    if (found !== -1) throw new Error("Review duplicate sale lines.");
    found = index;
  }
  return found;
}

export function findMixedCartLine(lines: readonly DraftLine[], ref: MixedCartLineRef) {
  return lines[uniqueLineIndex(lines, ref)];
}

export function removeMixedCartLine(lines: readonly DraftLine[], ref: MixedCartLineRef) {
  const index = uniqueLineIndex(lines, ref);
  if (index < 0) throw new Error("This sale line has changed. Open it again.");
  return lines.filter((_, i) => i !== index);
}

/**
 * Add or edit an exact price line. Never treat choosing the other price as
 * permission to change an existing line. An old unconfirmed line can only be
 * confirmed by opening it explicitly and keeping its saved quantity and terms.
 */
export function putMixedCartLine(
  lines: readonly DraftLine[],
  line: DraftLine,
  product: SaleProduct,
  validate: NonNullable<Parameters<typeof putSaleLine>[3]>,
  editing?: MixedCartLineRef,
): DraftLine[] {
  const mode = confirmedSaleLineMode(line);
  if (!mode || product.id !== line.productId) throw new Error("Choose this drink’s pricing.");
  const issue = saleLinePricingIssue("exact", mode, line.quantity);
  if (issue) throw new Error(issue);

  const target = { productId: line.productId, mode };
  const index = uniqueLineIndex(lines, target);
  const pending = uniqueLineIndex(lines, { productId: line.productId, mode: "unconfirmed" });
  if (editing?.mode === "unconfirmed") {
    if (editing.productId !== line.productId || pending < 0 ||
        lines.some((saved, i) => i !== pending && saved.productId === line.productId))
      throw new Error("This sale line has changed. Open it again.");
    const saved = lines[pending];
    const a = saved.quantity;
    const b = line.quantity;
    if (a.crates !== b.crates || a.fraction !== b.fraction ||
        (a.eighths ?? 0) !== (b.eighths ?? 0) || a.bottles !== b.bottles)
      throw new Error("Confirm pricing before changing the saved quantity.");
    validate(product, b);
    return lines.map((item, i) => i === pending
      ? { ...saved, priceMode: mode, confirmedPriceMode: mode } : item);
  }
  if (pending >= 0) throw new Error("Confirm the existing drink’s pricing before adding another line.");
  if (editing && (editing.productId !== target.productId || editing.mode !== target.mode || index < 0))
    throw new Error("Open the other pricing line separately to edit it.");
  if (!editing && index >= 0) throw new Error("Open the existing pricing line to edit it.");
  const [saved] = putSaleLine([], line, product, validate);
  return index < 0 ? [...lines, saved] : lines.map((item, i) => i === index ? saved : item);
}
