import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SetupCrateForm } from "@/components/setup-crate-form";
import { loadOwnerAssortment } from "@/lib/businesses/setup";

export default async function PackagingSettings({ params }: {
  params: Promise<{ businessId: string }>;
}) {
  const { businessId } = await params;
  const result = await loadOwnerAssortment(businessId);
  if (result.state !== "ready") notFound();
  return (
    <section className="mx-auto max-w-2xl space-y-4 pb-8">
      <Link href={`/businesses/${businessId}/drinks`} className="quiet-link inline-flex">
        ← Setup checklist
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
