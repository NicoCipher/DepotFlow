"use server";

import { revalidatePath } from "next/cache";
import { isUuid } from "@/domain/ids";
import { salePaymentRpc } from "@/lib/depot/sale-payments";
import { createClient } from "@/lib/supabase/server";

export type SalePaymentState = { message: string; saved: boolean };

export async function saveSalePayment(_previous: SalePaymentState, form: FormData): Promise<SalePaymentState> {
  const read = (key: string) => String(form.get(key) ?? "").trim();
  const depot = read("depot"), sale = read("sale"), request = read("request");
  const mode = read("mode");
  const choice = read("existing");
  const [existing, chosenAmount] = mode === "link" ? choice.split(":") : ["", ""];
  const amount = mode === "link" ? chosenAmount : read("amount");
  const day = read("day"), method = read("method");
  const fail = (message: string) => ({ message, saved: false });
  if (![depot, sale, request].every(isUuid)) return fail("Reload this receipt and try again.");
  if (!/^\d+$/.test(amount ?? "") || !Number.isSafeInteger(Number(amount)) ||
      Number(amount) <= 0 || Number(amount) > 2147483647) return fail("Choose a receipt or enter a whole-naira amount.");
  if (mode === "link" ? !isUuid(existing) :
    mode !== "new" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !["cash","transfer","pos"].includes(method)) {
    return fail("Check the payment receipt, date or method.");
  }
  const client = await createClient();
  const { data, error } = await salePaymentRpc(client, "apply_depot_sale_payment", {
    p_depot: depot, p_sale: sale, p_request: request, p_existing: existing || null, p_amount: Number(amount),
    p_day: mode === "new" ? day : null, p_method: mode === "new" ? method : null,
  });
  if (error || typeof data !== "string" || !isUuid(data)) {
    return fail(error?.code === "22023"
      ? "That payment can’t be applied. Check the receipt and amount still due."
      : "Payment wasn’t confirmed. Reload the receipt before trying again.");
  }
  const root = `/businesses/${depot}`;
  revalidatePath(root);
  revalidatePath(root + "/records");
  revalidatePath(root + "/customers");
  revalidatePath(root + `/sales/${sale}/receipt`);
  return { message: mode === "link" ? "Payment linked. No money was recorded again." : "Payment saved for this sale.", saved: true };
}
