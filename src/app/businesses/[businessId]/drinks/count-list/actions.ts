"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isUuid } from "@/domain/ids";
import { parseOpeningQuantity } from "@/domain/opening-physical-count";
import { isOpeningPackKind, parseBulkDrinkCounts, type OpeningPackKind } from "@/domain/depot-bulk-counts";
import { createClient } from "@/lib/supabase/server";

export async function saveBulkDrinkCounts(_: { message: string }, form: FormData) {
  const id = String(form.get("business") ?? "");
  const ids = form.getAll("drink").map(String);
  if (!isUuid(id) || ids.length > 250 || new Set(ids).size !== ids.length || !ids.every(isUuid)) {
    return { message: "Reload the drink list and try again." };
  }
  const lines: { id: string; full: number | null; loose: number; packKind?: OpeningPackKind; packSize?: number }[] = [];
  for (const drink of ids) {
    const a = form.get(`full:${drink}`), b = form.get(`loose:${drink}`);
    if (a === null) {
      if (b === "") continue;
      const bottles = parseOpeningQuantity(b);
      if (bottles === null) return { message: "Enter a whole number of bottles or cans, or leave it blank for later." };
      lines.push({ id: drink, full: null, loose: bottles });
      continue;
    }
    if (a === "" && b === "") continue;
    const full = parseOpeningQuantity(a), loose = parseOpeningQuantity(b);
    if (full === null || loose === null) return { message: "Enter both numbers for a drink, or leave both blank for later." };
    const packKind = form.get(`packKind:${drink}`);
    if (packKind !== null) {
      const packSize = parseOpeningQuantity(form.get(`packSize:${drink}`));
      if (!isOpeningPackKind(packKind) || packSize === null || packSize < 1 || packSize > 120) {
        return { message: "Reload to get the latest pack sizes." };
      }
      lines.push({ id: drink, full, loose, packKind, packSize });
    } else {
      lines.push({ id: drink, full, loose });
    }
  }
  if (!lines.length) return { message: "Enter at least one drink count." };
  const supabase = await createClient();
  const saved = await supabase.rpc("save_depot_bulk_drink_counts", { p_business_id: id, p_lines: lines });
  const rows = saved.error ? null : parseBulkDrinkCounts(saved.data);
  if (!rows || !lines.every(l => rows.some(r => r.catalogueId === l.id && r.fullCrates === l.full && r.looseBottles === l.loose))) {
    return { message: "Couldn’t confirm the count. Reopen this page to see what’s saved." };
  }
  const base = `/businesses/${id}/drinks`;
  revalidatePath(base);
  revalidatePath(`${base}/count-list`);
  redirect(`${base}/count-list?saved=1`);
}

export async function correctBulkDrinkCount(_: { message: string; stale?: boolean }, form: FormData) {
  const business = String(form.get("business") ?? "");
  const drink = String(form.get("drink") ?? "");
  const revision = String(form.get("revision") ?? "");
  const rawFull = form.get("full");
  const full = rawFull === null ? null : parseOpeningQuantity(rawFull);
  const loose = parseOpeningQuantity(form.get("loose"));
  if (![business, drink, revision].every(isUuid) || (rawFull !== null && full === null) || loose === null) {
    return { message: "Enter a whole number in each count field." };
  }
  const supabase = await createClient();
  const result = await supabase.rpc("correct_depot_bulk_drink_count", {
    p_business_id: business, p_catalogue_id: drink, p_expected_revision: revision, p_full: full, p_loose: loose,
  });
  if (result.error?.code === "40001") {
    return { message: "This count was updated in another tab. Reload before editing it again.", stale: true };
  }
  const data = result.data;
  if (result.error || !data || typeof data !== "object" || Array.isArray(data) ||
      typeof data.editRevision !== "string" || !isUuid(data.editRevision)) {
    return { message: "Couldn’t confirm the correction. Reload the list to check the saved count." };
  }
  if (data.editRevision === revision) return { message: "These numbers already match the saved count." };
  const base = `/businesses/${business}/drinks`;
  revalidatePath(base);
  revalidatePath(`${base}/count-list`);
  redirect(`${base}/count-list?corrected=1`);
}

export async function confirmOpeningCrates(_: { message: string; stale?: boolean }, form: FormData) {
  const business = String(form.get("business") ?? "");
  const token = String(form.get("token") ?? "");
  if (!isUuid(business) || !/^[a-f0-9]{64}$/.test(token)) {
    return { message: "Reload the list to review the crate matches.", stale: true };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("confirm_saved_opening_crates", {
    p_business_id: business, p_review_token: token,
  });
  if (error?.code === "40001") return { message: "The counts or crate details changed. Reload to check them again.", stale: true };
  if (error || !data || typeof data !== "object" || Array.isArray(data)
      || typeof data.confirmed !== "number" || data.confirmed < 1) {
    return { message: "Couldn’t verify the update. Reload to see which crate matches are saved.", stale: true };
  }
  const base = `/businesses/${business}`;
  revalidatePath(base);
  revalidatePath(`${base}/opening`);
  revalidatePath(`${base}/stock`);
  revalidatePath(`${base}/drinks`, "layout");
  redirect(`${base}/drinks/count-list?crates=confirmed`);
}
