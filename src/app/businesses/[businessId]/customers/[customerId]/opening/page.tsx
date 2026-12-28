import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { SetupCustomerOpeningForm } from "@/components/setup-customer-opening-form";
import { isUuid } from "@/domain/ids";
import { businessDateInLagos, validCapturedOpeningDate } from "@/domain/opening-business-date";
import { readSavedOpeningEmpties } from "@/domain/saved-customer-opening";
import { formatBusinessDate } from "@/domain/sales";
import { loadOwnerAssortment } from "@/lib/businesses/setup";
import { createClient } from "@/lib/supabase/server";

export default async function NewDepotCustomerOpeningPage({
  params,
}: {
  params: Promise<{ businessId: string; customerId: string }>;
}) {
  const { businessId, customerId } = await params;
  if (!isUuid(businessId) || !isUuid(customerId)) notFound();
  const owner = await loadOwnerAssortment(businessId);
  if (owner.state !== "ready") {
    return (
      <section className="mx-auto max-w-xl space-y-3">
        <Link href="/businesses" className="depot-flow-control"><CustomerIcon name="chevron" className="size-4 rotate-180"/> Your depots</Link>
        <h1 className="text-xl font-bold">Customer opening is not enabled</h1>
        <p className="text-sm text-[var(--review-muted)]">
          Existing customer balances remain locked until multi-business
          onboarding receives release approval. No amounts were changed.
        </p>
      </section>
    );
  }
  const supabase = await createClient();
  const [customerResponse, existingResponse] = await Promise.all([
    supabase.from("customers").select("id,name,business_id")
      .eq("id", customerId).eq("business_id", businessId)
      .is("archived_at", null).maybeSingle(),
    supabase.from("customer_opening_balances")
      .select("id,amount,deposit_amount,business_date,crates,bottles,business_id")
      .eq("customer_id", customerId).eq("business_id", businessId)
      .maybeSingle(),
  ]);
  if (customerResponse.error || !customerResponse.data ||
      customerResponse.data.business_id !== businessId) notFound();
  if (existingResponse.error ||
      existingResponse.data?.business_id &&
        existingResponse.data.business_id !== businessId) {
    throw new Error("Could not verify this customer's opening records.");
  }

  const savedCrates = readSavedOpeningEmpties(existingResponse.data?.crates, "crate");
  const savedBottles = readSavedOpeningEmpties(existingResponse.data?.bottles, "bottle");
  const savedDate = existingResponse.data?.business_date;
  const crates = owner.snapshot.crateTypes.map((c) => ({
    type: c.id,
    name: `${c.name} · ${c.family} · ${c.pockets} pockets`,
  }));
  const bottleTypes = Array.from(new Set(
    owner.snapshot.configuredDrinks
      .filter((p) => p.active && p.returnable && p.bottleType)
      .map((p) => p.bottleType as string),
  )).sort().map((type) => ({ type, name: type }));

  return (
    <section className="mx-auto w-full max-w-3xl space-y-4 pb-8">
      <Link href={`/businesses/${businessId}/customers`} className="depot-flow-control -ml-3">
        <CustomerIcon name="chevron" className="size-4 rotate-180"/> Customers
      </Link>
      <header className="depot-identity-card flex items-start gap-3 rounded-2xl border p-4 sm:p-5">
        <span aria-hidden="true" className="depot-identity-icon grid size-11 shrink-0 place-items-center rounded-xl"><CustomerIcon name="history" className="size-5"/></span>
        <div className="min-w-0">
          <p className="depot-identity-eyebrow text-xs font-extrabold uppercase tracking-wide">{owner.name} · Customer setup</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight">Opening balances</h1>
          <p className="mt-1 break-words text-sm font-semibold">{customerResponse.data.name}</p>
          <p className="mt-1 text-sm text-[var(--review-muted)]">Record what was outstanding before DepotFlow. This is not a new sale or payment.</p>
        </div>
      </header>
      {existingResponse.data ? (
        <section aria-label="Saved customer opening" className="space-y-3 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4">
          <h2 className="flex items-center gap-2 font-extrabold"><CustomerIcon name="check" className="size-5"/> Opening balances already recorded</h2>
          <p className="text-sm text-[var(--review-muted)]">
            These are the balances recorded at setup, not what the customer owes today.
          </p>
          {validCapturedOpeningDate(savedDate) &&
            <p className="text-xs text-[var(--review-muted)]">Opening date: <time dateTime={savedDate}>{formatBusinessDate(savedDate)}</time></p>}
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <p>Old debt owed to depot
              <strong className="block text-lg tabular-nums">
                ₦{existingResponse.data.amount.toLocaleString("en-NG")}
              </strong>
            </p>
            <p>Refundable deposit held
              <strong className="block text-lg tabular-nums">
                ₦{existingResponse.data.deposit_amount.toLocaleString("en-NG")}
              </strong>
            </p>
          </div>
          <div className="grid gap-3 border-t border-[var(--rule)] pt-3 sm:grid-cols-2">
            {([["crate", "Crates owed at opening", savedCrates], ["bottle", "Bottles owed at opening", savedBottles]] as const)
              .map(([kind, label, rows]) => (
                <section key={kind} aria-label={label} className="space-y-1.5 text-sm">
                  <h3 className="flex items-center gap-2 font-semibold"><CustomerIcon name={kind} className="size-4"/>{label}</h3>
                  {rows === null ? <p className="text-[var(--review-muted)]">Couldn’t verify the saved entries.</p>
                    : rows.length === 0 ? <p className="text-[var(--review-muted)]">None recorded</p>
                    : <dl className="divide-y divide-[var(--rule)]">
                      {rows.map(row => <div key={row.type} className="flex items-start justify-between gap-3 py-1.5">
                        <dt className="min-w-0 break-words">{row.name}</dt>
                        <dd className="shrink-0 font-bold tabular-nums">{row.quantity}</dd>
                      </div>)}
                    </dl>}
                </section>
              ))}
          </div>
        </section>
      ) : (
        <SetupCustomerOpeningForm
          businessId={businessId}
          customerId={customerId}
          requestId={randomUUID()}
          businessDate={businessDateInLagos()}
          crates={crates}
          bottleTypes={bottleTypes}
        />
      )}
      <Link href={`/businesses/${businessId}/customers`}
        className="depot-flow-control gap-2">
        <CustomerIcon name="return" className="size-4"/> Back to customers
      </Link>
    </section>
  );
}
