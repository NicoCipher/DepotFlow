"use server";

import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { isUuid } from "@/domain/ids";
import { parseOpeningQuantity, isValidDrinkOpeningQuantity } from "@/domain/opening-physical-count";
import { businessDateInLagos, validCapturedOpeningDate } from "@/domain/opening-business-date";
import { loadOwnerAssortment } from "@/lib/businesses/setup";
import { createClient } from "@/lib/supabase/server";

export type OpeningCountState = {
  message: string;
  receipt?: {
    kind: OpeningKind; resource: string; name: string; total: number;
    split?: { fullCrates: number; looseBottles: number };
    nextRequestId: string; nextBusinessDate: string;
  };
};

type OpeningKind = "drink" | "crate" | "bottle";

/** This action cannot create ordinary stock adjustments or activate a
 * business; it invokes only the explicitly gated first-opening RPC.
 */
export async function recordBusinessOpeningCount(
  _previous: OpeningCountState,
  form: FormData,
): Promise<OpeningCountState> {
  const businessId = String(form.get("business_id") ?? "");
  const requestId = String(form.get("request_id") ?? "");
  const kind = String(form.get("kind") ?? "") as OpeningKind;
  const resource = String(form.get("resource") ?? "").trim();
  const capturedBusinessDate = form.get("business_date");
  if (!validCapturedOpeningDate(capturedBusinessDate)) {
    return { message: "The original count date is missing or invalid. Reopen starting stock." };
  }

  if (!isUuid(businessId) || !isUuid(requestId) ||
    !["drink", "crate", "bottle"].includes(kind)) {
    return { message: "The depot or stock request is invalid. Reload the page." };
  }
  const assortment = await loadOwnerAssortment(businessId);
  if (assortment.state !== "ready") {
    return { message: "This depot's starting stock cannot be recorded yet." };
  }

  const { snapshot } = assortment;
  let quantity: number | null;
  let loose = 0;
  let pack = 0;
  let name = resource;

  if (kind === "drink") {
    const drink = snapshot.configuredDrinks.find((p) =>
      p.id === resource && p.active);
    if (!drink || !isUuid(resource) || !drink.packSize ||
      !Number.isInteger(drink.packSize) || drink.packSize <= 0) {
      return { message: "Choose an active drink belonging to this depot." };
    }
    pack = drink.packSize;
    name = drink.name;
    quantity = parseOpeningQuantity(form.get("full_crates"));
    const readLoose = parseOpeningQuantity(form.get("loose_bottles"));
    if (quantity === null || readLoose === null ||
      !isValidDrinkOpeningQuantity(quantity, readLoose, pack)) {
      return { message: "Enter whole numbers of crates and loose bottles within the stock limit." };
    }
    loose = readLoose;
  } else {
    quantity = parseOpeningQuantity(form.get("quantity"));
    if (quantity === null) return { message: "Enter a valid whole-unit count, including zero." };
    if (kind === "crate") {
      const crate = snapshot.crateTypes.find((c) => c.id === resource && isUuid(resource));
      if (!crate) return { message: "Choose an exact crate type belonging to this depot." };
      name = crate.name;
    }
    if (kind === "bottle" && !snapshot.configuredDrinks.some((d) =>
      d.active && d.returnable && d.bottleType === resource)) {
      return { message: "Choose a returnable bottle type configured for this depot." };
    }
  }

  // The underlying DB procedure independently checks the same ownership,
  // per-item first-only rule, live product metadata, exact request UUID,
  // snapshot setup status and all currently disabled permissions.
  const supabase = await createClient();
  if (kind === "drink" && loose >= pack) {
    const capability = await supabase.rpc("supports_exact_opening_drink_count", { p_business_id: businessId });
    if (capability.error || capability.data !== true) {
      return { message: "This depot can’t yet save a crate-sized loose count unchanged. No count was saved." };
    }
  }
  const { data, error } = await supabase.rpc("record_business_physical_opening", {
    p_business_id: businessId,
    p_request_id: requestId,
    p_kind: kind,
    p_resource: resource,
    p_quantity: quantity,
    p_loose: loose,
    p_pack: pack,
    p_business_date: capturedBusinessDate,
  });

  const total = kind === "drink" ? quantity * pack + loose : quantity;
  const count = data && typeof data === "object" && !Array.isArray(data) ? data.count : null;
  if (error || !count || typeof count !== "object" || Array.isArray(count) ||
    (kind === "drink" ? count.total : count.quantity) !== total ||
    !data || typeof data !== "object" || Array.isArray(data) ||
    data.businessId !== businessId || data.requestId !== requestId ||
    data.kind !== kind || data.resource !== resource) {
    return {
      message: "The count was not confirmed. Check this depot's saved counts before trying again.",
    };
  }

  revalidatePath(`/businesses/${businessId}`);
  revalidatePath(`/businesses/${businessId}/stock`);
  // Only a confirmed, matching RPC result can produce a receipt, never URL input.
  return {
    message: "",
    receipt: {
      kind, resource, name, total,
      ...(kind === "drink" ? { split: { fullCrates: quantity, looseBottles: loose } } : {}),
      nextRequestId: randomUUID(), nextBusinessDate: businessDateInLagos(),
    },
  };
}
