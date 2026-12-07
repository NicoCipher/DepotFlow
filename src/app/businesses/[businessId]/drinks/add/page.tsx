import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { SetupDrinkForm } from "@/components/setup-drink-form";
import { loadOwnerAssortment } from "@/lib/businesses/setup";
import { parseCatalogueCrates } from "@/domain/depot-catalogue-crate";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/domain/ids";

export default async function AddDepotDrinkPage({
  params, searchParams,
}: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ catalogue?: string }>;
}) {
  const { businessId } = await params;
  const { catalogue } = await searchParams;
  if (!isUuid(businessId) || typeof catalogue !== "string" ||
      !isUuid(catalogue)) notFound();
  const result = await loadOwnerAssortment(businessId);
  if (result.state !== "ready") return (
    <section className="mx-auto max-w-xl space-y-3">
      <Link href="/businesses" className="depot-flow-control -ml-3"><CustomerIcon name="chevron" className="size-4 rotate-180" /> Your depots</Link>
      <h1>Drink setup is not available</h1>
      <p className="text-sm text-stone-600">
        {result.state === "incomplete"
          ? "The drink catalogue is incomplete. No prices or products can be configured from a partial list."
          : "This rollout is disabled. No stock, prices or drinks were changed."}
      </p>
    </section>
  );
  const { snapshot } = result;
  const drink = snapshot.catalogue.find((x) => x.id === catalogue);
  if (!drink) notFound();
  const already = snapshot.configuredDrinks.some((x) => x.catalogueId === catalogue);
  const supabase = await createClient();
  const reference = await supabase.rpc("read_depot_crate_reference", { p_business_id: businessId });
  const crate = (reference.error ? [] : parseCatalogueCrates(reference.data))
    .find((row) => row.catalogueId === drink.id);
  return (
    <section className="mx-auto w-full max-w-xl space-y-5 pb-8">
      <Link href={`/businesses/${businessId}/drinks/catalogue`} className="depot-flow-control -ml-3">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Choose drinks
      </Link>
      <header>
        <p className="text-xs font-bold uppercase tracking-widest text-emerald-800">
          {result.name} · Drink setup
        </p>
        <h1 className="mt-2 text-2xl font-extrabold">{drink.name}</h1>
        {drink.manufacturer && <p className="mt-1 text-sm text-stone-600">{drink.manufacturer}</p>}
        {!already && crate?.setupReady && (
          <p className="mt-2 text-sm leading-6 text-stone-600">
            DepotFlow supplies the packaging. Enter your selling prices.
          </p>
        )}
      </header>
      {already ? (
        <div className="rounded-2xl bg-stone-100 p-4">
          <h2 className="font-bold">Already configured for this depot</h2>
          <p className="mt-1 text-sm text-stone-600">
            Adding it again would risk duplicate pricing and stock records.
          </p>
        </div>
      ) : !crate?.setupReady ? (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
          <CustomerIcon name="attention" className="mt-0.5 size-5 shrink-0" />
          <div>
            <h2 className="font-bold">Packaging confirmation needed</h2>
            <p className="mt-1 text-sm leading-6">
              DepotFlow hasn’t verified the packaging for this setup step. Go back to your selected drinks to continue with the other items.
            </p>
          </div>
        </div>
      ) : (
        <>
          <section aria-label="Catalogue packaging" className="flex items-start gap-3 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4">
            <CustomerIcon name="crate" className="mt-0.5 size-5 shrink-0" />
            <div>
              <h2 className="font-bold">{crate.label}</h2>
              <p className="text-sm text-[var(--review-muted)]">{crate.pockets} bottles per full crate</p>
            </div>
          </section>
          <SetupDrinkForm businessId={businessId} catalogueId={drink.id}
            requestId={randomUUID()} version={crate.version} />
        </>
      )}
    </section>
  );
}
