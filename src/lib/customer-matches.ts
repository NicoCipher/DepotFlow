import "server-only";
import { exactCustomerNameFilter, possibleCustomerPhoneForms, type CustomerMatch } from "@/domain/customers";
import type { createClient } from "@/lib/supabase/server";

/** Callers must first check legacy owner access or the selected depot's ownership. */
export async function readCustomerMatches(
  supabase: Awaited<ReturnType<typeof createClient>>,
  scope: { kind: "original" } | { kind: "depot"; businessId: string },
  { name, phone }: { name: string; phone: string },
): Promise<CustomerMatch[] | null> {
  const phones = possibleCustomerPhoneForms(phone);
  const candidateRows = () => {
    const query = supabase.from("customers").select("id,name,phone")
      .is("archived_at", null).order("id").limit(5);
    return scope.kind === "depot" ? query.eq("business_id", scope.businessId) : query;
  };
  const [byName, byPhone] = await Promise.all([
    name && name.length <= 120 ? candidateRows().or(exactCustomerNameFilter(name)) : null,
    phones.length ? candidateRows().in("phone", phones) : null,
  ]);
  if (byName?.error || byPhone?.error) return null;
  const matches = [...new Map([...(byPhone?.data ?? []), ...(byName?.data ?? [])]
    .map(customer => [customer.id, customer])).values()];
  if (scope.kind === "depot" || !matches.length) return matches;

  // A legacy owner may also belong to newer depots. Use the existing
  // legacy-only scoped RPC, not just the union of rows visible to the login.
  const legacy = await supabase.rpc("customer_account_snapshot", { p_customer_ids: matches.map(row => row.id) });
  if (legacy.error) return null;
  const allowed = new Set(legacy.data?.map(row => row.customer_id));
  return matches.filter(row => allowed.has(row.id));
}
