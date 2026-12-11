import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CustomerForm } from "@/components/customer-form";
import { CustomerIcon } from "@/components/customer-icon";
import { isUuid } from "@/domain/ids";
import { getDepotPageSession, readDepotPageMemberships } from "@/lib/businesses/depot-page-session";
import { editBusinessCustomer } from "../../actions";

export default async function ManageBusinessCustomerPage({
  params,
}: { params: Promise<{ businessId: string; customerId: string }> }) {
  const { businessId, customerId } = await params;
  if (!isUuid(businessId) || !isUuid(customerId)) notFound();
  const { supabase, user, authError } = await getDepotPageSession();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");
  const { data: businesses, error: listError } = await readDepotPageMemberships(supabase);
  if (listError || !businesses?.some(item => item.business_id === businessId &&
      item.member_kind === "owner" && item.business_status === "active")) notFound();

  const { data: customer, error } = await supabase.from("customers")
    .select("id,business_id,name,phone,business_name,address")
    .eq("business_id", businessId).eq("id", customerId).is("archived_at", null).maybeSingle();
  if (error || !customer || customer.business_id !== businessId || customer.id !== customerId) notFound();
  const accountHref = `/businesses/${businessId}/customers/${customerId}/pay`;
  return <section className="mx-auto w-full max-w-xl space-y-4 pb-8">
    <Link className="depot-flow-control" href={accountHref}>
      <CustomerIcon name="chevron" className="size-4 rotate-180"/> Customer account
    </Link>
    <h1>Manage Customer</h1>
    <CustomerForm key={customerId} id={customerId} editing
      phoneOptional editAction={editBusinessCustomer.bind(null, businessId)}
      editCancelHref={accountHref}
      initialValues={{ name: customer.name, phone: customer.phone ?? "",
        business_name: customer.business_name ?? "", address: customer.address ?? "" }}/>
  </section>;
}
