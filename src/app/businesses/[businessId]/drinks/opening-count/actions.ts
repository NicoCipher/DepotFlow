"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isUuid } from "@/domain/ids";
import { isValidDrinkOpeningQuantity, parseOpeningQuantity } from "@/domain/opening-physical-count";
import { parsePrepriceOpening } from "@/domain/depot-preprice";
import { createClient } from "@/lib/supabase/server";

export async function saveOpeningBeforePrice(_: { message: string }, form: FormData) {
  const business = String(form.get("business") ?? "");
  const catalogue = String(form.get("catalogue") ?? "");
  const step = String(form.get("step") ?? "");
  const first = parseOpeningQuantity(form.get("first"));
  const loose = form.get("second");
  const second = step === "price" && loose === "" ? null : parseOpeningQuantity(loose);
  if (!isUuid(business) || !isUuid(catalogue) || first === null ||
      !["drink", "empties", "price"].includes(step) ||
      (step !== "price" && second === null) ||
      (step === "drink" && !isValidDrinkOpeningQuantity(first, second, 12)) ||
      (step === "price" && (first < 50 || first % 50 !== 0 ||
        (second === null && loose !== "") || (second !== null && second % 50 !== 0)))) {
    return { message: step === "price" ? "Enter a selling price in ₦50 increments." : "Enter both whole counts. Use zero only if you checked." };
  }
  const supabase = await createClient();
  const result = await supabase.rpc("save_depot_preprice_opening", {
    p_business_id: business, p_catalogue_id: catalogue, p_step: step, p_first: first, p_second: second,
  });
  const raw = result.data;
  const done = raw && typeof raw === "object" && !Array.isArray(raw) && raw.step === "done";
  if (result.error || (!done && !parsePrepriceOpening(raw))) {
    return { message: "Couldn’t confirm this entry. Reopen setup to check what’s already saved." };
  }
  const base = `/businesses/${business}`;
  revalidatePath(base);
  revalidatePath(`${base}/drinks`);
  revalidatePath(`${base}/stock`);
  redirect(done ? `${base}/drinks?priced=${catalogue}` : `${base}/drinks`);
}
