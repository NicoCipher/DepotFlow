import Link from "next/link";
import { CustomerIcon } from "@/components/customer-icon";
import { DepotDrinkSelection } from "@/components/depot-drink-selection";
import { depotDrinkDraftKey } from "@/domain/depot-drink-draft";
import { catalogueImageUrl } from "@/domain/product-images";
import { loadOwnerAssortment, loadDepotCrateReference } from "@/lib/businesses/setup";
import { isUuid } from "@/domain/ids";

export default async function DepotDrinkCataloguePage({
  params,searchParams,
}: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ q?: string; review?: string }>;
}) {
  const { businessId } = await params;
  if (!isUuid(businessId)) return null;
  const data = await loadOwnerAssortment(businessId);
  if (data.state !== "ready") return (
    <section className="mx-auto max-w-2xl space-y-4">
      <Link href="/businesses" className="depot-flow-control -ml-3"><CustomerIcon name="chevron" className="size-4 rotate-180" /> Your depots</Link>
      <h1>{data.state === "incomplete"
        ? "Complete drinks catalogue is unavailable"
        : "Drink setup is not available yet"}</h1>
      <p className="text-sm text-stone-600">
        {data.state === "incomplete"
          ? "The catalogue is larger than the safe setup preview limit. Setup is paused until the full list can be loaded; no prices or stock were changed."
          : "No prices, crates or stock were changed. Guided setup is locked until the multi-business release has been approved."}
      </p>
    </section>
  );

  const search = await searchParams;
  const { snapshot } = data;
  const reference = await loadDepotCrateReference(businessId);
  const legacyPackaging = snapshot.crateTypes.length > 0 && (reference.state === "not-installed" ||
    (reference.state === "ready" && reference.hasPriorPackaging));
  return (
    <DepotDrinkSelection
      key={`${data.ownerId}:${businessId}:${search.review === "1" ? "review" : "edit"}`}
      draftKey={depotDrinkDraftKey(data.ownerId, businessId)}
      initialReview={search.review === "1"}
      base={`/businesses/${businessId}`}
      name={data.name}
      catalogue={snapshot.catalogue.map((item) => ({
        id: item.id, name: item.name, manufacturer: item.manufacturer,
        image: catalogueImageUrl(item.imagePath),
        packagingReady: legacyPackaging || (reference.state === "ready" &&
          reference.drinks.get(item.id)?.ready === true),
      }))}
      configuredIds={snapshot.configuredDrinks.map((item) => item.catalogueId)}
      legacyPackaging={legacyPackaging}
      managedPackaging={reference.state === "ready" && !legacyPackaging}
      initialQuery={typeof search.q === "string" ? search.q.trim().slice(0, 100) : ""}
    />
  );
}
