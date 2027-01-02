"use server";

import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { isUuid } from "@/domain/ids";
import { parseDepotPriceInput, parseExpectedDepotPrice } from "@/domain/depot-crate-selling-prices";
import { createClient } from "@/lib/supabase/server";

export async function saveCrateSellingPrice(businessId: string, productId: string, form: FormData) {
  return saveScopedSellingPrice("crate", businessId, productId, form);
}

export async function saveBottleSellingPrice(businessId: string, productId: string, form: FormData) {
  return saveScopedSellingPrice("bottle", businessId, productId, form);
}

async function saveScopedSellingPrice(unit: "crate" | "bottle", businessId: string, productId: string, form: FormData) {
  if (!isUuid(businessId) || !isUuid(productId)) notFound();
  const path = "/businesses/" + businessId + "/prices/manage";
  const queryValue = form.get("q");
  const query = typeof queryValue === "string" ? queryValue.trim().slice(0, 80) : "";
  const finish = (status: string): never => {
    const params = new URLSearchParams({ status });
    if (query) params.set("q", query);
    if (form.get("product") === productId) params.set("product", productId);
    if (unit === "bottle") {
      params.set("unit", "bottle");
      if (form.get("retailPending") === "1") params.set("retailPending", "1");
    }
    else if (form.get("pending") === "1") params.set("pending", "1");
    redirect(path + "?" + params.toString());
  };
  const nextPrice = parseDepotPriceInput(form.get("price"));
  const oldPrice = parseExpectedDepotPrice(form.get("expectedPrice"));
  const revision = form.get("revision");
  if (nextPrice === null || oldPrice === undefined ||
      typeof revision !== "string" || (revision !== "" && !isUuid(revision))) {
    return finish("invalid");
  }
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");

  // Rechecks the active owner and depot and compares both price and revision
  // inside the same transaction that changes the selling price.
  const savePrice = supabase.rpc.bind(supabase) as unknown as (
    name: "save_depot_crate_selling_price" | "save_depot_bottle_selling_price",
    args: { p_business_id: string; p_product_id: string; p_expected_price: number | null;
      p_expected_revision: string | null; p_price: number },
  ) => PromiseLike<{ error: { code: string } | null }>;
  const { error } = await savePrice(unit === "bottle" ? "save_depot_bottle_selling_price" : "save_depot_crate_selling_price", {
    p_business_id: businessId, p_product_id: productId, p_expected_price: oldPrice,
    p_expected_revision: revision || null, p_price: nextPrice,
  });
  if (error?.code === "42501") notFound();
  if (error?.code === "40001" || error?.code === "PT409") return finish("stale");
  if (error?.code === "22023") return finish("invalid");
  if (error) return finish("unknown");
  const base = "/businesses/" + businessId;
  for (const target of [base, path, base + "/stock", base + "/sales"]) revalidatePath(target);
  return finish("saved");
}

export async function setRetailPriceReminder(businessId: string, productId: string, enabled: boolean, form: FormData) {
  if (!isUuid(businessId) || !isUuid(productId) || typeof enabled !== "boolean") notFound();
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");
  const change = supabase.rpc.bind(supabase) as unknown as (
    name: "set_owner_retail_price_reminder",
    args: { p_business_id: string; p_product_id: string; p_enabled: boolean },
  ) => PromiseLike<{ data: unknown; error: { code: string } | null }>;
  const { data, error } = await change("set_owner_retail_price_reminder", {
    p_business_id: businessId, p_product_id: productId, p_enabled: enabled,
  });
  if (error?.code === "42501") notFound();
  const base = "/businesses/" + businessId;
  const editor = base + "/prices/manage";
  if (!error && data === true) {
    revalidatePath(base);
    revalidatePath(editor);
  }
  const params = new URLSearchParams({ unit: "bottle",
    status: !error && data === true ? (enabled ? "reminder-added" : "reminder-removed") : "reminder-failed",
  });
  if (form.get("product") === productId) params.set("product", productId);
  if (form.get("retailPending") === "1") params.set("retailPending", "1");
  redirect(editor + "?" + params.toString());
}

export async function rememberBlockedRetailPrice(businessId: string, productId: string, expectedOwnerId: string) {
  if (!isUuid(businessId) || !isUuid(productId) || !isUuid(expectedOwnerId)) return false;
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || user?.id !== expectedOwnerId) return false;
  // The existing owner-only RPC rechecks the depot, drink and still-missing price.
  const change = supabase.rpc.bind(supabase) as unknown as (
    name: "set_owner_retail_price_reminder",
    args: { p_business_id: string; p_product_id: string; p_enabled: true },
  ) => PromiseLike<{ data: unknown; error: unknown }>;
  const { data, error } = await change("set_owner_retail_price_reminder", {
    p_business_id: businessId, p_product_id: productId, p_enabled: true,
  });
  if (error || data !== true) return false;
  const base = "/businesses/" + businessId;
  revalidatePath(base);
  revalidatePath(base + "/prices/manage");
  return true;
}
