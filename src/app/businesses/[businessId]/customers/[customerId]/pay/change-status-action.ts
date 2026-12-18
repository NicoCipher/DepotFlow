"use server";

import { revalidatePath } from "next/cache";
import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";

export async function recordCustomerChangeStatus(
  _previous: {message: string},
  form: FormData,
): Promise<{message: string}> {
  const businessId = String(form.get("businessId") ?? "");
  const customerId = String(form.get("customerId") ?? "");
  const saleId = String(form.get("saleId") ?? "");
  const requestId = String(form.get("requestId") ?? "");
  const kind = form.get("kind");
  if (![businessId,customerId,saleId,requestId].every(isUuid) ||
      (kind !== "paid" && kind !== "opened") || form.get("confirmed") !== "on") {
    return {message:"Confirm what happened before saving."};
  }
  const supabase = await createClient();
  const {data: {user}, error: authError} = await supabase.auth.getUser();
  if (authError || !user) return {message:"Sign in again to record this change."};
  const {data,error} = await supabase.rpc("record_business_customer_change_status",{
    p_business_id:businessId,p_customer_id:customerId,p_sale_id:saleId,p_request_id:requestId,p_kind:kind,
  });
  if (error || !["paid","opened","already_paid","already_open"].includes(String(data))) {
    return {message:"Couldn’t confirm the update. Refresh this account before trying again."};
  }
  revalidatePath(`/businesses/${businessId}/customers/${customerId}/pay`);
  return {message:data === "paid" || data === "already_paid" ? "Change marked paid." : "Change marked still owed."};
}
