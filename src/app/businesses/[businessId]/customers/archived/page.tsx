import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CustomerDirectoryCard, CustomerDirectoryCards } from "@/components/customer-account-ui";
import { CustomerIcon } from "@/components/customer-icon";
import { isUuid } from "@/domain/ids";
import { getDepotPageSession, readDepotPageMemberships } from "@/lib/businesses/depot-page-session";

export default async function ArchivedDepotCustomers({ params, searchParams }: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { businessId } = await params;
  if (!isUuid(businessId)) notFound();
  const { supabase, user, authError } = await getDepotPageSession();
  if (!user || authError) redirect("/sign-in?next=%2Fbusinesses");
  const { data: businesses, error } = await readDepotPageMemberships(supabase);
  if (error || !businesses?.some(item => item.business_id === businessId &&
    item.member_kind === "owner" && item.business_status === "active")) notFound();
  const requested = Number((await searchParams).page ?? 1);
  const page = Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, 10000) : 1;
  const offset = (page - 1) * 50;
  const { data, error: loadError, count } = await supabase.from("customers")
    .select("id,business_id,name,phone", {count:"exact"})
    .eq("business_id", businessId).not("archived_at", "is", null)
    .order("name").order("id").range(offset, offset + 49);
  if (loadError || !data || count === null || data.some(item => item.business_id !== businessId))
    throw new Error("Could not verify this depot’s archived customers.");
  const base = `/businesses/${businessId}/customers`;
  return <section className="mx-auto w-full max-w-5xl space-y-3 pb-8">
    <Link href={base} className="depot-flow-control"><CustomerIcon name="chevron" className="size-4 rotate-180"/> Customers</Link>
    <h1>Archived customers</h1>
    {data.length > 0 ? <CustomerDirectoryCards>
      {data.map(customer => <CustomerDirectoryCard key={customer.id} name={customer.name} phone={customer.phone}
        href={`${base}/${customer.id}/pay`}/>)}
    </CustomerDirectoryCards> : <p className="text-sm text-[var(--review-muted)]">No archived customers on this page.</p>}
    {(page > 1 || offset + 50 < count) && <nav aria-label="Archived customer pages" className="flex justify-between gap-2">
      {page > 1 ? <Link className="depot-flow-control" href={`${base}/archived?page=${page - 1}`}>Previous</Link> : <span/>}
      {offset + 50 < count && <Link className="depot-flow-control" href={`${base}/archived?page=${page + 1}`}>Next</Link>}
    </nav>}
  </section>;
}
