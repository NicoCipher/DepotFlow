"use server";

import { isUuid } from "@/domain/ids";
import { fixtureBinding, writeFixtureConsent, type FixtureConsent } from "@/lib/businesses/phone-alerts-fixture";
import { createClient } from "@/lib/supabase/server";

export async function savePhoneAlertsFixture(businessId: string, _previous: FixtureConsent | null,
  form: FormData): Promise<FixtureConsent | null> {
  const binding = await fixtureBinding(true);
  if (!binding || !isUuid(businessId)) return null;
  const revision = form.get("revision");
  const enabled = form.get("enabled");
  if (typeof revision !== "string" || !/^(0|[1-9][0-9]{0,14})$/.test(revision) ||
      (enabled !== "yes" && enabled !== "no")) return null;

  const client = await createClient();
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError || !user) return null;
  const { data: memberships, error } = await client.rpc("list_my_businesses_for_setup");
  if (error || !memberships?.some(item => item.business_id === businessId &&
    item.member_kind === "owner" && item.business_status === "active")) return null;

  // Cookie-scoped RPC repeats and locks the authority under the write transaction.
  return writeFixtureConsent(client, businessId, binding, Number(revision), enabled === "yes");
}
