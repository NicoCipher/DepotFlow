import Link from "next/link";
import { returnQuantity, type LinkedSettlement } from "@/domain/customer-return-history";

const number = new Intl.NumberFormat("en-NG");

export function CustomerPickupSettlement({ settlement, businessId }: {
  settlement: LinkedSettlement;
  businessId: string;
}) {
  const total = returnQuantity(settlement.bottles);
  return <div className="space-y-1 text-sm">
    <p className="wrap-break-word">
      {number.format(total)} {total === 1 ? "bottle" : "bottles"} from{" "}
      <Link className="font-semibold underline underline-offset-2" href={`/businesses/${businessId}/sales/${settlement.saleId}/receipt`}>
        {settlement.receipt}
      </Link>{" "}settled with this pickup.
      {settlement.saleVoided && " The sale was later voided."}
    </p>
    <p className="wrap-break-word text-[var(--review-muted)]">
      {settlement.bottles.map(({ name, quantity }) => `${number.format(quantity)} ${name}`).join(" · ")}
    </p>
  </div>;
}
