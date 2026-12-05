import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { SetupDrinkForm } from "@/components/setup-drink-form";
import { DepotReferencePriceForm } from "@/components/depot-reference-price-form";
import { loadOwnerAssortment, loadDepotCrateReference } from "@/lib/businesses/setup";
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
  const reference = await loadDepotCrateReference(businessId);
  const preset = reference.state === "ready" ? reference.drinks.get(catalogue) : undefined;
  const legacyPackaging = snapshot.crateTypes.length > 0 &&
    (reference.state === "not-installed" || (reference.state === "ready" && reference.hasPriorPackaging));
  const pockets = preset?.pockets;
  const usePreset = reference.state === "ready" && preset?.ready && typeof pockets === "number" && !legacyPackaging;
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
        {!already && legacyPackaging && (
          <p className="mt-2 text-sm leading-6 text-stone-600">
            Confirm the packaging and selling prices for this depot.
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
      ) : usePreset ? (
        <DepotReferencePriceForm businessId={businessId} catalogueId={drink.id} productId={randomUUID()}
          version={reference.version} label={preset.label} brewery={preset.brewery} pockets={pockets} />
      ) : !legacyPackaging ? (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
          <CustomerIcon name="attention" className="mt-0.5 size-5 shrink-0" />
          <div>
            <h2 className="font-bold">Packaging confirmation needed</h2>
            <p className="mt-1 text-sm leading-6">
              Choose the drinks you sell first. You can set a price once packaging is confirmed.
            </p>
          </div>
        </div>
      ) : (
        <SetupDrinkForm businessId={businessId} catalogueId={drink.id}
          productId={randomUUID()} crates={snapshot.crateTypes} />
      )}
    </section>
  );
}
