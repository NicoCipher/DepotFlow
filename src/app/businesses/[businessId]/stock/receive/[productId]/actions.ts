"use server";

import { revalidatePath } from "next/cache";
import { isUuid } from "@/domain/ids";
import { validateBusinessDate } from "@/domain/stock-count";
import { businessDateInLagos } from "@/domain/opening-business-date";

function receivingDate(value: string): string {
  const date=validateBusinessDate(value);
  if(date>businessDateInLagos()) throw new Error("Choose today or an earlier business date.");
  return date;
}
import {
  businessReceivingSaveError, receivingPreview, unconfirmedBusinessReceiving,
  type BusinessReceivingSaveState, type ReceivingState,
} from "@/domain/receiving";
import { createClient } from "@/lib/supabase/server";

async function receivingAccess(
  supabase: Awaited<ReturnType<typeof createClient>>,
  businessId: string,
  expectedOwnerId?: string,
): Promise<"allowed" | "sign-in" | "unavailable"> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if ((!user && !authError) || authError?.name === "AuthSessionMissingError") return "sign-in";
  if (authError || !user) return "unavailable";
  if (expectedOwnerId && user.id !== expectedOwnerId) return "sign-in";
  const { data: businesses, error: listError } =
    await supabase.rpc("list_my_businesses_for_setup");
  if (listError || !businesses?.some((item) =>
    item.business_id === businessId &&
    item.member_kind === "owner" &&
    item.business_status === "active"
  )) return "unavailable";
  const { data, error } = await supabase.rpc("can_receive_business_stock", {
    p_business_id: businessId,
  });
  return !error && data === true ? "allowed" : "unavailable";
}

export async function reviewBusinessReceiving(
  businessId: string,
  productId: string,
  _previous: ReceivingState,
  form: FormData,
): Promise<ReceivingState> {
  const crates = String(form.get("crates") ?? "");
  const rawDate = String(form.get("business_date") ?? "");
  if (!isUuid(businessId) || !isUuid(productId)) {
    return { crates, businessDate: rawDate, message: "This stock item is invalid." };
  }
  const supabase = await createClient();
  if ((await receivingAccess(supabase, businessId)) !== "allowed") {
    return { crates, businessDate: rawDate, message: "Stock receiving is not available to this depot owner yet." };
  }
  let businessDate: string;
  try { businessDate = receivingDate(rawDate); }
  catch { return { crates, businessDate: rawDate, message: "Choose a valid business date.", field: "businessDate" }; }

  const product = await supabase.from("products")
    .select("id,business_id,name,size,bottles_per_crate,crate_type_id,is_active,crate_types!products_crate_type_id_fkey(name,pocket_count),stock!stock_product_id_fkey(total_bottles)")
    .eq("id", productId).eq("business_id", businessId).maybeSingle();
  if (product.error || !product.data || product.data.business_id !== businessId || !product.data.is_active) {
    return { crates, businessDate, message: "This drink is no longer available in this depot." };
  }
  const empty = await supabase.from("empty_crate_stock")
    .select("business_id,crate_type_id,quantity")
    .eq("business_id", businessId)
    .eq("crate_type_id", product.data.crate_type_id)
    .maybeSingle();
  if (empty.error || (empty.data && empty.data.business_id !== businessId)) {
    return { crates, businessDate, message: "Could not verify matching empty crates. Try again." };
  }

  try {
    const snapshot = receivingPreview(crates, {
      stock: product.data.stock?.total_bottles ?? 0,
      empties: empty.data?.quantity ?? 0,
      bottlesPerCrate: product.data.bottles_per_crate,
      crateType: product.data.crate_types.name,
      crateDescription: undefined,
      crateTypeId: product.data.crate_type_id,
    });
    return {
      crates,
      businessDate,
      review: {
        ...snapshot,
        businessDate,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not review this receipt.";
    return {
      crates,
      businessDate,
      message: message === "Not enough empty crates of this type."
        ? "Not enough matching empty crates are recorded now. Check the latest count or enter fewer crates."
        : ["Enter a positive whole number of crates.", "That would exceed the stock limit."].includes(message)
          ? message
          : "Could not review this receipt. Check the quantity and try again.",
      field: message === "Choose a valid business date." ? "businessDate" : "crates",
    };
  }
}

export async function confirmBusinessReceiving(
  businessId: string,
  productId: string,
  requestId: string,
  ownerId: string,
  review: NonNullable<ReceivingState["review"]>,
): Promise<BusinessReceivingSaveState> {
  if (![businessId, productId, requestId, ownerId].every(isUuid)) {
    return { message: "Go back and review the latest amounts.", outcome: "rejected" };
  }
  let businessDate: string;
  try {
    businessDate = receivingDate(review.businessDate);
    receivingPreview(String(review.crates), review);
  } catch {
    return { message: "The review is no longer valid. Go back and review the quantity again.", outcome: "rejected" };
  }
  try {
    const supabase = await createClient();
    const access = await receivingAccess(supabase, businessId, ownerId);
    if (access === "sign-in") return unconfirmedBusinessReceiving(true);
    if (access === "unavailable") {
      return {
        outcome: "unconfirmed",
        message: "Receiving is unavailable, so this receipt could not be confirmed. Keep this tab open and retry the same receipt when access is restored.",
      };
    }

    const { data, error } = await supabase.rpc("receive_business_stock", {
      p_business_id: businessId,
      p_request_id: requestId,
      p_product_id: productId,
      p_crates: review.crates,
      p_expected_stock: review.stock,
      p_expected_empties: review.empties,
      p_expected_bottles_per_crate: review.bottlesPerCrate,
      p_expected_crate_type_id: review.crateTypeId,
      p_business_date: businessDate,
    });
    if (error) return businessReceivingSaveError(error.code, error.message);
    if (!data || typeof data !== "object" || Array.isArray(data) ||
        data.businessId !== businessId || data.requestId !== requestId ||
        typeof data.stock_after !== "number" || typeof data.empties_after !== "number" ||
        data.stock_after !== review.stockAfter || data.empties_after !== review.emptiesAfter) {
      return unconfirmedBusinessReceiving();
    }
    revalidatePath(`/businesses/${businessId}/stock`);
    revalidatePath(`/businesses/${businessId}/sales`);
    return {
      message: "Stock received successfully.",
      outcome: "saved",
      stockAfter: data.stock_after,
      emptiesAfter: data.empties_after,
    };
  } catch {
    return unconfirmedBusinessReceiving();
  }
}
