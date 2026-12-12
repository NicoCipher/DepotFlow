import { CustomerEmptiesTerms, ManageCustomerPage } from "@/components/customer-account-page";
import { notFound, redirect } from "next/navigation";
import { ArchiveCustomerControl } from "@/components/archive-customer-control";
import { CustomerForm } from "@/components/customer-form";
import { isUuid } from "@/domain/ids";
import { getDepotPageSession, readDepotPageMemberships } from "@/lib/businesses/depot-page-session";
import { allowBusinessCustomerEmpties, archiveBusinessCustomer, editBusinessCustomer, requireBusinessCustomerDeposit, restoreBusinessCustomer } from "../../actions";

export default async function ManageBusinessCustomerPage({
  params, searchParams,
}: { params: Promise<{ businessId: string; customerId: string }>; searchParams: Promise<{ saved?: string }> }) {
  const { businessId, customerId } = await params;
  if (!isUuid(businessId) || !isUuid(customerId)) notFound();
  const { supabase, user, authError } = await getDepotPageSession();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");
  const { data: businesses, error: listError } = await readDepotPageMemberships(supabase);
  if (listError || !businesses?.some(item => item.business_id === businessId &&
      item.member_kind === "owner" && item.business_status === "active")) notFound();

  const { data: customer, error } = await supabase.from("customers")
    .select("id,business_id,name,phone,business_name,address,archived_at,empties_deposit_required")
    .eq("business_id", businessId).eq("id", customerId).maybeSingle();
  if (error || !customer || customer.business_id !== businessId || customer.id !== customerId) notFound();
  const accountHref = `/businesses/${businessId}/customers/${customerId}/pay`;
  const { saved } = await searchParams;
  return <ManageCustomerPage accountHref={accountHref}>
    <p className="text-sm font-semibold">{customer.name}</p>
    {saved === "failed" && <p role="alert" className="text-sm text-red-800">Couldn’t save that change.</p>}
    {saved === "terms" && <p role="status" className="text-sm text-emerald-800">Empties terms saved.</p>}
    {!customer.archived_at && <><CustomerForm key={customerId} id={customerId} editing
      phoneOptional editAction={editBusinessCustomer.bind(null, businessId)}
      editCancelHref={accountHref}
      initialValues={{ name: customer.name, phone: customer.phone ?? "",
        business_name: customer.business_name ?? "", address: customer.address ?? "" }}/>
    <CustomerEmptiesTerms depositRequired={customer.empties_deposit_required}
      canOwe={allowBusinessCustomerEmpties.bind(null, businessId, customerId)}
      requireDeposit={requireBusinessCustomerDeposit.bind(null, businessId, customerId)}/>
    </>}
    <ArchiveCustomerControl id={customerId} archived={Boolean(customer.archived_at)}
      onArchive={archiveBusinessCustomer.bind(null, businessId)}
      onRestore={restoreBusinessCustomer.bind(null, businessId)}/>
  </ManageCustomerPage>;
}
