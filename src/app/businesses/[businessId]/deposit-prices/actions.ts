"use server";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { isUuid } from "@/domain/ids";
import { isRateFingerprint, parseDepositPrice } from "@/domain/depot-deposit-price-settings";
import { createClient } from "@/lib/supabase/server";

export async function saveDepositPrice(businessId: string, kind: "bottle" | "crate", form: FormData) {
  if (!isUuid(businessId)) notFound();
  const path = `/businesses/${businessId}/deposit-prices`;
  const fromCheckout = form.get("from_checkout") === "yes";
  const resultPath = (status: string) => `${path}?status=${status}${fromCheckout?"&from=checkout":""}`;
  const fail = (status: string): never => redirect(resultPath(status));
  const revision = form.get("revision");
  if (typeof revision !== "string" || !/^(0|[1-9]\d*)$/.test(revision) || !Number.isSafeInteger(Number(revision))) fail("invalid");
  if (kind !== "bottle" && kind !== "crate") fail("invalid");

  const bottle = kind === "bottle" ? parseDepositPrice(form.get("bottle")) : null;
  const full = kind === "crate" ? parseDepositPrice(form.get("full")) : null;
  const crateOnly = kind === "crate" ? parseDepositPrice(form.get("crateOnly")) : null;
  const crate = kind === "crate" ? form.get("crate") : null;
  const fingerprint = kind === "crate" ? form.get("fingerprint") : null;
  if (bottle === undefined || full === undefined || crateOnly === undefined ||
      (kind === "crate" && (typeof crate !== "string" || !isUuid(crate) || !isRateFingerprint(fingerprint)))) fail("invalid");
  // The RPC rechecks membership, exact crate identity and revision in the write transaction.
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");
  const { error } = await supabase.rpc("save_depot_deposit_price_setting", {
    p_business_id: businessId, p_kind: kind, p_expected_revision: Number(revision),
    p_crate_type_id: typeof crate === "string" ? crate : null,
    p_physical_identity: typeof fingerprint === "string" ? fingerprint : null,
    p_full_crate_amount: full ?? null, p_crate_only_amount: crateOnly ?? null, p_bottle_amount: bottle ?? null,
  });
  if (error?.code === "42501") notFound();
  if (error?.code === "40001") fail("stale");
  if (error?.code === "55000") fail("packaging");
  if (error?.code === "22023") fail("invalid");
  if (error) fail("unknown");
  revalidatePath(`/businesses/${businessId}/sales`);
  redirect(resultPath("saved"));
}
