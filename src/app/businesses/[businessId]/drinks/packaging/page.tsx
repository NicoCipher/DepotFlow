import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { SetupCrateForm } from "@/components/setup-crate-form";
import { loadOwnerAssortment, loadDepotCrateReference } from "@/lib/businesses/setup";

export default async function PackagingSettings({ params }: {
  params: Promise<{ businessId: string }>;
}) {
  const { businessId } = await params;
  const result = await loadOwnerAssortment(businessId);
  if (result.state !== "ready") notFound();
  const reference = await loadDepotCrateReference(businessId);
  if (reference.state === "unavailable" ||
      (reference.state === "ready" && !reference.hasPriorPackaging)) {
    redirect(`/businesses/${businessId}/drinks/catalogue`);
  }
  return (
    <section className="mx-auto max-w-2xl space-y-4 pb-8">
      <Link href={`/businesses/${businessId}/drinks`} className="depot-flow-control -ml-3">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Setup checklist
      </Link>
      <h1 className="text-2xl font-extrabold">Packaging settings</h1>
      <p className="text-sm text-[var(--review-muted)]">You don’t need to change these settings to choose your drinks.</p>
      {result.snapshot.crateTypes.map((crate) => (
        <p className="text-sm" key={crate.id}>
          {crate.name} · {crate.pockets} pockets · {crate.family}
        </p>
      ))}
      <SetupCrateForm businessId={businessId} crateId={randomUUID()} />
    </section>
  );
}
