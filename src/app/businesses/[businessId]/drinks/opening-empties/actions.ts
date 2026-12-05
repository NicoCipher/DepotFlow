"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { isUuid } from "@/domain/ids";
import { openingBreweryCodes, parseOpeningBreweryEmpties } from "@/domain/opening-brewery-empties";
import { parseOpeningQuantity } from "@/domain/opening-physical-count";
import { createClient } from "@/lib/supabase/server";

export async function saveBreweryEmpties(_: { message: string; stale?: boolean }, form: FormData) {
  const business = form.get("business");
  if (typeof business !== "string" || !isUuid(business)) return { message: "Reload this page before saving." };
  const lines = [];
  for (const brewery of openingBreweryCodes) {
    const raw = form.get(brewery);
    if (raw === "") continue;
    const quantity = parseOpeningQuantity(raw);
    const rev = form.get(`rev:${brewery}`);
    if (quantity === null || typeof rev !== "string" || (rev !== "" && !isUuid(rev))) {
      return { message: "Enter whole crate counts, or leave uncounted breweries blank." };
    }
    lines.push({ brewery, quantity, revision: rev || null });
  }
  if (!lines.length) return { message: "Enter at least one crate count. Use zero only if you checked and found none." };
  const supabase = await createClient();
  const result = await supabase.rpc("save_opening_brewery_empties", { p_business_id: business, p_lines: lines });
  if (result.error?.code === "40001") return { message: "A crate count changed in another tab. Reload before saving.", stale: true };
  const rows = result.error ? null : parseOpeningBreweryEmpties(result.data);
  if (!rows || !lines.every(x => rows.some(r => r.brewery === x.brewery && r.quantity === x.quantity))) {
    return { message: "Couldn’t confirm the save. Reload to check your saved counts." };
  }
  const path = `/businesses/${business}/drinks/opening-empties`;
  revalidatePath(path);
  revalidatePath(`/businesses/${business}/drinks/count-list`);
  redirect(`${path}?saved=1`);
}
