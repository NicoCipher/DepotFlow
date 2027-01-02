import { salePriceUnitLabel, type SaleCatalog, type SaleDraft } from "@/domain/sale-builder";
import { confirmedSaleLineMode } from "@/domain/sale-pricing-choice";

// Identifies an unfinished sale even when prices can't yet be confirmed.
export function InterruptedSaleDrinks({ lines, products }: {
  lines: SaleDraft["lines"];
  products: SaleCatalog["products"];
}) {
  if (!lines.length) return <p className="text-sm text-[var(--review-muted)]">No drinks added yet</p>;

  const drinks = lines.map(line => {
    const item = products.find(p => p.id === line.productId);
    const mode = confirmedSaleLineMode(line);
    return (
      <li key={line.productId} className="break-words">
        <p className="font-semibold">{item ? [item.name, item.size].filter(Boolean).join(" ") : "Drink unavailable"}</p>
        <p className="text-sm text-[var(--review-muted)]">
          {salePriceUnitLabel(line.quantity)}
          {mode && (line.loosePriceMode === "retail" ? " · Wholesale crates + retail bottles" : mode === "wholesale" ? " · Wholesale" : " · Retail")}
        </p>
      </li>
    );
  });

  return (
    <div>
      <ul className="space-y-2">{drinks.slice(0, 2)}</ul>
      {drinks.length > 2 && (
        <details>
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">
            {drinks.length - 2} more {drinks.length === 3 ? "drink" : "drinks"}
          </summary>
          <ul className="space-y-2">{drinks.slice(2)}</ul>
        </details>
      )}
    </div>
  );
}
