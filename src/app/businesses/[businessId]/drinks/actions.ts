"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parseBusinessAssortment } from "@/domain/business-assortment";
import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";

export type SetupActionState = { message: string };
const unavailable = "This depot's guided setup is not available. No changes were saved.";

async function verifiedSetup(businessId: string) {
  if (!isUuid(businessId)) return null;
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (!user || userError) return null;
  const { data: businesses, error } = await supabase.rpc("list_my_businesses_for_setup");
  if (error || !businesses?.some((b) =>
    b.business_id === businessId && b.business_status === "setup")) return null;
  // The privileged backend independently checks owner membership + gate.
  const setup = await supabase.rpc("preview_business_assortment_setup", {
    p_business_id: businessId,
  });
  if (setup.error || !setup.data ||
    !parseBusinessAssortment(setup.data, businessId)) return null;
  // Reject missing counts/truncation on POST too. A caller must never be
  // able to bypass a capped/partial GET by submitting an old form.
  return { supabase };
}

export async function addSetupCrate(
  _prior: SetupActionState, form: FormData,
): Promise<SetupActionState> {
  const businessId = String(form.get("business_id") ?? "");
  const requestId = String(form.get("crate_id") ?? "");
  const name = String(form.get("name") ?? "").trim();
  const family = String(form.get("family") ?? "").trim();
  const variant = String(form.get("variant") ?? "").trim();
  const pockets = Number(form.get("pockets"));
  if (!isUuid(requestId) || name.length < 1 || name.length > 120 ||
      family.length < 1 || family.length > 80 || variant.length > 120 ||
      !Number.isSafeInteger(pockets) || pockets < 1 || pockets > 120) {
    return { message: "Enter the exact crate name, brewery and bottle pockets." };
  }
  const verified = await verifiedSetup(businessId);
  if (!verified) return { message: unavailable };
  const { error } = await verified.supabase.rpc("create_business_crate_type", {
    p_business_id: businessId,
    p_crate_type_id: requestId,
    p_name: name,
    p_empty_family: family,
    p_pocket_count: pockets,
    p_variant: variant || null,
  });
  if (error) return {
    message: "Could not save this crate. Check your business and crate details before retrying.",
  };
  redirect(`/businesses/${businessId}/drinks/catalogue`);
}

function optionalPrice(value: FormDataEntryValue | null) {
  if (!value || String(value).trim() === "") return null;
  return Number(value);
}

export async function addSetupDrink(
  _prior: SetupActionState, form: FormData,
): Promise<SetupActionState> {
  const businessId = String(form.get("business_id") ?? "");
  const requestId = String(form.get("request_id") ?? "");
  const catalogueId = String(form.get("catalogue_id") ?? "");
  const version = Number(form.get("reference_version"));
  const price = Number(form.get("full_price"));
  const bottlePrice = optionalPrice(form.get("bottle_price"));
  if (![businessId, requestId, catalogueId].every(isUuid) ||
      !Number.isInteger(version) || version < 1 || version > 2147483647) {
    return { message: "Reopen the drink from the catalogue and try again." };
  }
  const validPrice = (value: number, min: number) => Number.isInteger(value) &&
    value >= min && value <= 2147483647 && value % 50 === 0;
  if (!validPrice(price, 50) || (bottlePrice !== null && !validPrice(bottlePrice, 0))) {
    return { message: "Enter a selling price in ₦50 increments." };
  }
  const verified = await verifiedSetup(businessId);
  if (!verified) return { message: unavailable };
  const { error } = await verified.supabase.rpc("add_depot_reference_drink", {
    p_business_id: businessId, p_request_id: requestId, p_catalogue_id: catalogueId,
    p_reference_version: version, p_full_price: price, p_bottle_price: bottlePrice,
  });
  if (error?.message === "Existing physical crate needs reconciliation before setup") return {
    message: "This depot already has a crate that needs checking. No drink or stock was added.",
  };
  if (error) return {
    message: "Could not add this drink. Reopen it to check the packaging and whether it is already set up.",
  };
  revalidatePath(`/businesses/${businessId}`);
  redirect(`/businesses/${businessId}/drinks?priced=${catalogueId}`);
}
