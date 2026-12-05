import Link from "next/link";
import { notFound } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { OpeningBreweryEmptiesForm } from "@/components/opening-brewery-empties-form";
import { SuccessToast } from "@/components/success-toast";
import { parseOpeningBreweryEmpties } from "@/domain/opening-brewery-empties";
import { loadOwnerAssortment } from "@/lib/businesses/setup";
import { createClient } from "@/lib/supabase/server";

export default async function OpeningEmpties({ params, searchParams }: {
  params: Promise<{ businessId: string }>; searchParams: Promise<{ saved?: string }>;
}) {
  const { businessId } = await params;
  const setup = await loadOwnerAssortment(businessId);
  if (setup.state !== "ready") notFound();
  const supabase = await createClient();
  const [result, search] = await Promise.all([supabase.rpc("read_opening_brewery_empties", { p_business_id: businessId }), searchParams]);
  const rows = result.error ? null : parseOpeningBreweryEmpties(result.data);
  if (!rows) notFound();
  return (
    <section className="mx-auto w-full max-w-xl space-y-4 pb-8">
      {search.saved === "1" && <SuccessToast message="Empty crate counts saved." />}
      <Link href={`/businesses/${businessId}/drinks/count-list`} className="depot-flow-control -ml-3">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Drink counts
      </Link>
      <header>
        <p className="text-sm font-semibold text-[var(--review-muted)]">{setup.name} · Depot setup</p>
        <h1 className="mt-1 text-2xl font-extrabold">Count empty crates</h1>
        <p className="mt-2 text-sm">Count crates with no full drinks, grouped by brewery. Count the crate itself even if it holds empty bottles. Leave out crates customers still owe.</p>
      </header>
      {rows.every(row => row.quantity !== null) && (
        <section aria-label="Finish empty crate counts" className="grid gap-2 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4">
          <p className="text-sm font-semibold">All three brewery counts are saved.</p>
          <Link href={`/businesses/${businessId}/drinks`} className="primary flex min-h-12 items-center justify-center gap-2">
            Finish empty crate counts <CustomerIcon name="arrow" className="size-4" />
          </Link>
        </section>
      )}
      <OpeningBreweryEmptiesForm key={rows.map(row => row.revision ?? "-").join(":")} businessId={businessId} rows={rows} />
    </section>
  );
}
