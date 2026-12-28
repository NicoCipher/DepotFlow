import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { customerSearchFilter } from "@/domain/customers";
import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";
import { CustomerLinkForm } from "./customer-link-form";

export default async function WalkInCustomerPage({ params, searchParams }: {
  params: Promise<{ businessId: string; saleId: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const { businessId, saleId } = await params;
  if (!isUuid(businessId) || !isUuid(saleId)) notFound();
  const receipt = `/businesses/${businessId}/sales/${saleId}/receipt`;
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect(`/sign-in?next=${encodeURIComponent(receipt + "/customer")}`);

  const [businesses, sale, link] = await Promise.all([
    supabase.rpc("list_my_businesses_for_setup"),
    supabase.from("sales").select("customer_id,receipt_customer_name,receipt_number,receipt_status")
      .eq("business_id", businessId).eq("id", saleId).maybeSingle(),
    supabase.from("walk_in_sale_customers").select("customer_id")
      .eq("business_id", businessId).eq("sale_id", saleId).maybeSingle(),
  ]);
  if (businesses.error || !businesses.data?.some(b => b.business_id === businessId &&
      b.member_kind === "owner" && b.business_status === "active") ||
      sale.error || !sale.data?.receipt_number || sale.data.customer_id !== null ||
      sale.data.receipt_customer_name !== "Walk-in customer" ||
      sale.data.receipt_status !== "valid" || link.error) notFound();
  if (link.data) redirect(receipt);

  const query = await searchParams;
  const search = typeof query.q === "string" ? query.q.trim().slice(0, 120) : "";
  const result = search ? await supabase.from("customers").select("id,name,phone")
    .eq("business_id", businessId).is("archived_at", null)
    .or(customerSearchFilter(search)).order("name").order("id").limit(12) : null;

  return <section className="mx-auto w-full max-w-xl space-y-4 pb-8">
    <Link href={receipt} className="depot-flow-control">← Back to receipt</Link>
    <header className="depot-identity-card rounded-2xl border p-4">
      <p className="depot-identity-eyebrow text-xs font-extrabold uppercase">{sale.data.receipt_number}</p>
      <h1 className="mt-1 text-2xl font-extrabold">Add customer</h1>
      <p className="mt-1 text-sm">Add this sale to a customer’s history. The original receipt stays the same.</p>
    </header>
    <form action={receipt + "/customer"} className="space-y-2">
      <label className="text-sm font-semibold" htmlFor="customer-search">Find an existing customer</label>
      <div className="flex gap-2">
        <input id="customer-search" name="q" type="search" defaultValue={search} maxLength={120}
          placeholder="Name or phone" className="min-h-12 min-w-0 flex-1" />
        <button type="submit" className="secondary min-h-12">Search</button>
      </div>
    </form>
    {result?.error ? <p role="alert" className="text-sm">Search couldn’t load. Try again before adding a new customer.</p> :
      <>
        {search && result?.data?.length === 0 && <p className="text-sm">No customers match that search.</p>}
        {result?.data?.length === 12 && <p className="text-sm">Use a more specific name if you don’t see the right customer.</p>}
        <CustomerLinkForm businessId={businessId} saleId={saleId} requestId={randomUUID()} matches={result?.data ?? []} />
      </>}
  </section>;
}
