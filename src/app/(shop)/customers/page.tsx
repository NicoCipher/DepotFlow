import { CustomerDirectoryCard } from "@/components/customer-account-ui";
import { CustomerIcon } from "@/components/customer-icon";
import { CustomerDirectory } from "@/components/customer-directory";
import { customerHasOutstanding } from "@/domain/customer-overview";
import Link from "next/link";
import { requireOwner } from "@/lib/auth/owner";
import { customerSearchFilter } from "@/domain/customers";

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const supabase = await requireOwner();
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.trim().slice(0, 120) : "";
  const page = Math.max(1, Math.min(10000, Number.parseInt(params.page ?? "1", 10) || 1));
  let request = supabase
    .from("customers")
    .select("id,name,phone,business_name,money_owed!money_owed_customer_id_fkey(amount)", { count: "exact" })
    .is("archived_at", null)
    .order("name")
    .order("id")
    .range((page - 1) * 30, page * 30 - 1);
  if (query) request = request.or(customerSearchFilter(query));
  const { data, error, count } = await request;
  if (error) throw new Error("Could not load customers.");

  // The owner-only RPC groups counts in PostgreSQL, avoiding PostgREST's
  // response-row limit when many individual held-return entries exist.
  const ids = (data ?? []).map((customer) => customer.id);
  const accountResult = ids.length
    ? await supabase.rpc("customer_account_snapshot", { p_customer_ids: ids })
    : { data: [], error: null };
  if (accountResult.error) throw new Error("Could not load customer balances.");
  const accountById = new Map(
    (accountResult.data ?? []).map((account) => [account.customer_id, account]),
  );
  const pageUrl = (value: number) =>
    "/customers?" + new URLSearchParams({ q: query, page: String(value) }).toString();

  return (
    <div className="pb-8">
      <CustomerDirectory path="/customers" query={query} total={count ?? 0} page={page}
        hasNext={(count ?? 0) > page * 30} previousHref={pageUrl(page-1)} nextHref={pageUrl(page+1)} addHref="/customers/new">
          {data?.length ? data.map(customer => {
            const account = accountById.get(customer.id);
            const money = customer.money_owed?.amount ?? 0;
            const crates = account?.crates_owed ?? 0;
            const bottles = account?.bottles_owed ?? 0;
            const held = account?.held_entries ?? 0;
            return <CustomerDirectoryCard key={customer.id} name={customer.name} phone={customer.phone}
              subtitle={customer.business_name} href={"/customers/" + customer.id}
              balances={{ money, crates, bottles, held }} attention={customerHasOutstanding(money, crates, bottles, held)}/>;
          }) : null}
      </CustomerDirectory>
      <Link href="/customers/archived" className="quiet-link mt-4 inline-flex min-h-11 items-center gap-2 text-sm">
        <CustomerIcon name="archive" className="size-4 shrink-0"/> View archived customers
      </Link>
    </div>
  );
}
