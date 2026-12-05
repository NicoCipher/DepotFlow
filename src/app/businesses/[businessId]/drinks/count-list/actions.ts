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
