"use server";
import { notFound, redirect } from "next/navigation";
import { isUuid } from "@/domain/ids";
import { fixedCompleteDepositPrice, isRateFingerprint, parseDepositPrice, readDepotDepositPriceSettings } from "@/domain/depot-deposit-price-settings";
import { createClient } from "@/lib/supabase/server";

export async function saveDepositPrice(businessId: string, kind: "bottle" | "crate", form: FormData) {
  if (!isUuid(businessId)) notFound();
  const path = `/businesses/${businessId}/deposit-prices`;
  const fail = (status: string): never => redirect(`${path}?status=${status}`);
  const revision = form.get("revision");
  if (typeof revision !== "string" || !/^(0|[1-9]\d*)$/.test(revision) || !Number.isSafeInteger(Number(revision))) fail("invalid");
  if (kind !== "bottle" && kind !== "crate") fail("invalid");

  const bottle = kind === "bottle" ? parseDepositPrice(form.get("bottle")) : null;
  const useFixed = kind === "crate" && form.get("priceMode") === "fixed";
  let full = kind === "crate" && !useFixed ? parseDepositPrice(form.get("full")) : null;
  const crateOnly = kind === "crate" ? parseDepositPrice(form.get("crateOnly")) : null;
  const crate = kind === "crate" ? form.get("crate") : null;
  const fingerprint = kind === "crate" ? form.get("fingerprint") : null;
  if (bottle === undefined || full === undefined || crateOnly === undefined ||
      (kind === "crate" && (typeof crate !== "string" || !isUuid(crate) || !isRateFingerprint(fingerprint)))) fail("invalid");
  // The RPC rechecks membership, exact crate identity and revision in the write transaction.
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");
  if (useFixed) {
    // Re-read the current authoritative depot rate and exact crate identity.
    // The existing save RPC still checks the revision in the transaction.
    const { data, error } = await supabase.rpc("owner_depot_deposit_price_settings", { p_business_id: businessId });
    if (error?.code === "42501") notFound();
    const current = error ? null : readDepotDepositPriceSettings(data);
    if (!current) return fail("unknown");
    if (current.revision !== Number(revision)) return fail("stale");
    const option = current.availableCrates.find(c => c.id === crate && c.physicalIdentity === fingerprint);
    if (!option) return fail("packaging");
    full = fixedCompleteDepositPrice(current.bottleAmount, crateOnly ?? null, option.pockets);
    if (full === null) return fail("fixed");
  }
  const { error } = await supabase.rpc("save_depot_deposit_price_setting", {
    p_business_id: businessId, p_kind: kind, p_expected_revision: Number(revision),
    p_crate_type_id: typeof crate === "string" ? crate : null,
    p_physical_identity: typeof fingerprint === "string" ? fingerprint : null,
    p_full_crate_amount: full ?? null, p_crate_only_amount: crateOnly ?? null, p_bottle_amount: bottle ?? null,
  });
  if (error?.code === "42501") notFound();
  if (error?.code === "PT409" || error?.code === "40001") fail("stale");
  if (error?.code === "55000") fail("packaging");
  if (error?.code === "22023") fail("invalid");
  if (error) fail("unknown");
  redirect(`${path}?status=saved`);
}
