"use server";

import { revalidatePath } from "next/cache";
import { isUuid } from "@/domain/ids";
import { validCapturedOpeningDate } from "@/domain/opening-business-date";
import { createClient } from "@/lib/supabase/server";

type BalanceResult = { message: string; saved: boolean };

export async function recordBroughtForward(_previous: BalanceResult, form: FormData): Promise<BalanceResult> {
  const fail = (message: string): BalanceResult => ({ message, saved: false });
  const businessId = String(form.get("businessId") ?? "");
  const customerId = String(form.get("customerId") ?? "");
  const requestId = String(form.get("requestId") ?? "");
  const amount = String(form.get("amount") ?? "");
  const date = form.get("businessDate");
  const note = String(form.get("note") ?? "").trim();
  if (![businessId, customerId, requestId].every(isUuid)) return fail("Reopen this customer and try again.");
  if (!/^\d{1,10}$/.test(amount) || Number(amount) <= 0 || Number(amount) > 2147483647 ||
      !validCapturedOpeningDate(date) || date < "2000-01-01" || !note || note.length > 300 ||
      form.get("confirmed") !== "on") return fail("Check the amount, date, and source before saving.");

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return fail("Sign in again to record the old balance.");
  const { data, error } = await supabase.rpc("record_pilot_brought_forward", {
    p_business_id: businessId, p_customer_id: customerId, p_request_id: requestId,
    p_amount: Number(amount), p_business_date: date, p_note: note,
  });
  if (error?.code === "23505") return fail("This customer already has activity. No old balance was added.");
  if (error?.code === "42501") return fail("Recording old balances isn’t available in this depot.");
  if (error || !data || !isUuid(data)) return fail("Couldn’t confirm the save. Check the customer account before retrying.");
  const base = `/businesses/${businessId}`;
  revalidatePath(`${base}/customers/${customerId}/pay`);
  revalidatePath(`${base}/sales`);
  return { message: "Old balance recorded. No sale or payment was added.", saved: true };
}
