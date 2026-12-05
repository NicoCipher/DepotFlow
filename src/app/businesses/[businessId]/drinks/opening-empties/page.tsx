import Link from "next/link";
import { CustomerIcon } from "@/components/customer-icon";
import { OpeningReturnsForm } from "@/components/opening-returns-form";
import { parseOpeningReturns } from "@/domain/opening-returns";
import { loadOwnerAssortment } from "@/lib/businesses/setup";
import { createClient } from "@/lib/supabase/server";
import { notFound } from "next/navigation";

export default async function OpeningEmpties({ params }: {params: Promise<{ businessId: string }>}) {
  const { businessId } = await params;
  const setup = await loadOwnerAssortment(businessId);
  if (setup.state !== "ready") notFound();
  const supabase = await createClient();
  const result = await supabase.rpc("read_depot_opening_returns", { p_business_id: businessId });
  const snapshot = result.error ? null : parseOpeningReturns(result.data);
  const checklist = `/businesses/${businessId}/drinks`;
  return (
    <section className="mx-auto w-full max-w-xl space-y-4 pb-8">
      <Link href={checklist} className="depot-flow-control -ml-3">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Setup checklist
      </Link>
      <header>
        <p className="text-sm font-semibold text-[var(--review-muted)]">{setup.name} · Depot setup</p>
        <h1 className="mt-1 text-2xl font-extrabold">Count returns</h1>
        <p className="mt-2 text-sm">Count empty crates and bottles at the depot. Leave out anything customers still owe.</p>
      </header>
      {snapshot
        ? <OpeningReturnsForm businessId={businessId} initial={snapshot} checklist={checklist} />
        : <p role="status">Return counting isn’t available yet. Your drink counts are still saved.</p>}
    </section>
  );
}
