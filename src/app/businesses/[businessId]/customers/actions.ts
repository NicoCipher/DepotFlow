"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isUuid } from "@/domain/ids";
import { customerPhoneSearchPrefixes, validateCustomer, type CustomerErrors, type CustomerMatch, type CustomerFormState } from "@/domain/customers";
import { loadOwnerAssortment } from "@/lib/businesses/setup";
import { readCustomerMatches } from "@/lib/customer-matches";
import { createClient } from "@/lib/supabase/server";

export type NewBusinessCustomerState = {
  message: string; saved: boolean; errors?: CustomerErrors;
  customerId?: string;
  possibleMatches?: CustomerMatch[];
  matchCheckMessage?: string;
};
const notSaved = (message: string): NewBusinessCustomerState => ({ message, saved: false });

/** Add a customer to this tenant. Setup businesses are checked against the
 * guided assortment; active businesses are checked against live membership.
 * The database RPC independently enforces the status, gates and tenant scope.
 */
export async function addBusinessCustomer(
  _previous: NewBusinessCustomerState,
  form: FormData,
): Promise<NewBusinessCustomerState> {
  return registerCustomer(form, false);
}

export async function addCheckoutCustomer(
  _previous: NewBusinessCustomerState,
  form: FormData,
): Promise<NewBusinessCustomerState> {
  return registerCustomer(form, true);
}

async function registerCustomer(form: FormData, checkout: boolean): Promise<NewBusinessCustomerState> {
  const businessId = String(form.get("business_id") ?? "");
  const requestId = String(form.get("request_id") ?? "");
  if (!isUuid(businessId) || !isUuid(requestId)) {
    return notSaved("The customer request is invalid. Reload this depot's page.");
  }

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return notSaved("Sign in again as this depot's owner.");
  const { data: businesses, error: listError } =
    await supabase.rpc("list_my_businesses_for_setup");
  const business = businesses?.find((item) =>
    item.business_id === businessId &&
    item.member_kind === "owner" &&
    ["setup", "active"].includes(item.business_status)
  );
  if (listError || !business || (checkout && business.business_status !== "active")) {
    return notSaved("This depot is not available to your owner account.");
  }
  if (business.business_status === "setup") {
    const owner = await loadOwnerAssortment(businessId);
    if (owner.state !== "ready") {
      return notSaved("This depot's customer setup is not available yet.");
    }
  }

  const phone = String(form.get("phone") ?? "");
  const schema = !phone.trim() ? await supabase.from("walk_in_sale_customers")
    .select("sale_id", { head: true }).eq("business_id", businessId).limit(1) : null;
  const checked = validateCustomer({
    name: String(form.get("name") ?? ""),
    phone,
    business_name: String(form.get("business_name") ?? ""),
    address: String(form.get("address") ?? ""),
  }, { phoneOptional: schema !== null && !schema.error });
  const checking = form.get("customer_intent") === "check";
  if (checking && (!checked.data.name || !!checked.errors.name) &&
      !customerPhoneSearchPrefixes(checked.data.phone).length) {
    return { ...notSaved(""), matchCheckMessage: "Enter a name or a valid phone number to check." };
  }
  if (!checking && !checked.valid) {
    return { ...notSaved("Check the highlighted customer details."), errors: checked.errors };
  }

  if (checking || form.get("confirm_possible_duplicate") !== "yes") {
    const matches = await readCustomerMatches(supabase, { kind: "depot", businessId }, checked.data, checking);
    if (!matches) return notSaved("Couldn’t check existing customers. Try again before saving.");
    if (matches.length) return { ...notSaved(""), possibleMatches: matches };
    if (checking) return { ...notSaved(""), matchCheckMessage: "No matching customers found." };
  }

  const { data, error } = await supabase.rpc("register_business_customer", {
    p_business_id: businessId,
    p_request_id: requestId,
    p_name: checked.data.name,
    p_phone: checked.data.phone || null,
    p_customer_business_name: checked.data.business_name,
    p_address: checked.data.address,
  });
  if (error?.code === "42501") return notSaved("This account can’t add customers to this depot right now. Your details are still here.");
  if (error?.code === "22023") return notSaved("DepotFlow couldn’t use these details. Check the fields and try again.");
  if (error || !data || typeof data !== "object" || Array.isArray(data) ||
      data.businessId !== businessId || data.requestId !== requestId ||
      typeof data.customerId !== "string" || !isUuid(data.customerId) ||
      data.canOperate !== false) {
    return notSaved("Could not confirm this customer. Check your depot's customer list before trying again.");
  }
  const base = `/businesses/${businessId}`;
  revalidatePath(`${base}/customers`);
  // Clear any prefetched checkout catalogue for this owner's selected depot.
  revalidatePath(`${base}/sales`);
  if (checkout) return { saved: true, message: "Customer saved.", customerId: data.customerId };
  redirect(`${base}/customers?added=1&customer=${data.customerId}#customer-saved`);
}

export async function editBusinessCustomer(
  businessId: string,
  customerId: string,
  _previous: CustomerFormState,
  form: FormData,
): Promise<CustomerFormState> {
  const values = {
    name: String(form.get("name") ?? ""),
    phone: String(form.get("phone") ?? ""),
    business_name: String(form.get("business_name") ?? ""),
    address: String(form.get("address") ?? ""),
  };
  const failed = (message: string): CustomerFormState => ({ values, errors: {}, message });
  if (!isUuid(businessId) || !isUuid(customerId)) return failed("Reopen this customer account and try again.");
  const checked = validateCustomer(values, { phoneOptional: true });
  if (!checked.valid) return { values, errors: checked.errors, message: "Check the customer details." };
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return failed("Sign in again to save customer details.");
  const { data: businesses, error: listError } = await supabase.rpc("list_my_businesses_for_setup");
  if (listError || !businesses?.some(item => item.business_id === businessId &&
      item.member_kind === "owner" && item.business_status === "active")) {
    return failed("Your account can’t manage customers in this depot.");
  }
  // Existing column grants and row policies are the final authority. Never
  // update depot identity, old balances, payment terms, stock or receipts here.
  const updated = await supabase.from("customers")
    .update({ ...checked.data, phone: checked.data.phone || null })
    .eq("business_id", businessId).eq("id", customerId).is("archived_at", null)
    .select("id,business_id").maybeSingle();
  if (updated.error || updated.data?.id !== customerId || updated.data?.business_id !== businessId) {
    return failed("Customer details couldn’t be saved. Your changes are still here.");
  }
  const base = `/businesses/${businessId}`;
  const account = `${base}/customers/${customerId}`;
  revalidatePath(`${base}/customers`);
  revalidatePath(`${base}/sales`);
  revalidatePath(`${account}/pay`);
  revalidatePath(`${account}/edit`);
  redirect(`${account}/pay?updated=1`);
}

async function updateCustomerPreference(businessId: string, customerId: string,
  change: "archive" | "restore" | "can-owe" | "deposit") {
  if (!isUuid(businessId) || !isUuid(customerId)) redirect("/businesses");
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");
  const { data: businesses, error: listError } = await supabase.rpc("list_my_businesses_for_setup");
  if (listError || !businesses?.some(item => item.business_id === businessId &&
      item.member_kind === "owner" && item.business_status === "active")) redirect("/businesses");
  const changes = change === "archive" ? { archived_at: new Date().toISOString() } :
    change === "restore" ? { archived_at: null } : { empties_deposit_required: change === "deposit" };
  let request = supabase.from("customers").update(changes).eq("business_id", businessId).eq("id", customerId);
  request = change === "restore" ? request.not("archived_at", "is", null) : request.is("archived_at", null);
  const result = await request.select("id,business_id").maybeSingle();
  const base = `/businesses/${businessId}`;
  const account = `${base}/customers/${customerId}`;
  if (result.error || result.data?.id !== customerId || result.data?.business_id !== businessId)
    redirect(`${account}/edit?saved=failed`);
  revalidatePath(`${base}/customers`);
  revalidatePath(`${base}/customers/archived`);
  revalidatePath(`${base}/sales`);
  revalidatePath(`${account}/pay`);
  revalidatePath(`${account}/edit`);
  redirect(change === "archive" || change === "restore" ? `${account}/pay` : `${account}/edit?saved=terms`);
}

export async function archiveBusinessCustomer(businessId: string, customerId: string) {
  await updateCustomerPreference(businessId, customerId, "archive");
}
export async function restoreBusinessCustomer(businessId: string, customerId: string) {
  await updateCustomerPreference(businessId, customerId, "restore");
}
export async function allowBusinessCustomerEmpties(businessId: string, customerId: string) {
  await updateCustomerPreference(businessId, customerId, "can-owe");
}
export async function requireBusinessCustomerDeposit(businessId: string, customerId: string) {
  await updateCustomerPreference(businessId, customerId, "deposit");
}
