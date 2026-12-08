"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { validateCustomer } from "@/domain/customers";
import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";

export async function linkWalkInCustomer(_previous: string, form: FormData): Promise<string> {
  const businessId = String(form.get("businessId") ?? "");
  const saleId = String(form.get("saleId") ?? "");
  const requestId = String(form.get("requestId") ?? "");
  const customerId = String(form.get("customerId") ?? "").trim();
  if (![businessId, saleId, requestId].every(isUuid) || (customerId && !isUuid(customerId))) {
    return "Couldn’t read this sale. Open the receipt and try again.";
  }
  const checked = validateCustomer({
    name: String(form.get("name") ?? ""),
    phone: String(form.get("phone") ?? ""),
    business_name: "",
    address: "",
  }, { phoneOptional: true });
  if (!customerId && !checked.valid) return checked.errors.name ?? checked.errors.phone ?? "Check the customer details.";

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return "Sign in again to add a customer.";
  const { data, error } = await supabase.rpc("attach_walk_in_sale_customer", {
    p_business_id: businessId, p_sale_id: saleId,
    p_customer_id: customerId || null, p_request_id: requestId,
    p_name: customerId ? null : checked.data.name,
    p_phone: customerId ? null : checked.data.phone || null,
  });
  if (error?.code === "23505")
    return "Check the receipt first. If no customer is attached, search for an existing customer.";
  if (error?.code === "42501") return "This account can’t link a customer in this depot.";
  if (error || !isUuid(data)) return "Couldn’t confirm the link. Check the receipt before trying again.";

  const base = `/businesses/${businessId}`;
  const receipt = `${base}/sales/${saleId}/receipt`;
  revalidatePath(receipt);
  revalidatePath(`${base}/customers/${data}/pay`);
  revalidatePath(`${base}/customers`);
  revalidatePath(`${base}/sales`);
  revalidatePath(`${base}/records`);
  redirect(receipt);
}
