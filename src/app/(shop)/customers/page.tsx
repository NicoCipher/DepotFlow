import { CustomerDirectoryCard, CustomerDirectoryCards } from "@/components/customer-account-ui";
import { PageIntro } from "@/components/page-intro";
import { CustomerIcon } from "@/components/customer-icon";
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
      <PageIntro
        eyebrow="Customer accounts"
        title="Customers"
        description="Find someone, see what they owe and choose what to do next."
        action={
          <Link href="/customers/new" className="primary inline-flex w-full items-center justify-center gap-2 sm:w-auto">
            <CustomerIcon name="person" className="h-5 w-5" />
            Add customer
          </Link>
        }
      />

      <form action="/customers" role="search" className="mb-6 rounded-2xl border border-stone-200 bg-white p-4 sm:p-5">
        <label htmlFor="customer-search" className="font-semibold text-stone-900">Find a customer</label>
        <p className="mb-3 text-sm text-stone-600">Search by name or phone number.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="customer-search" key={query} name="q" type="search" maxLength={120}
            placeholder="Enter a name or phone number"
            defaultValue={query}
            className="min-w-0 flex-1"
          />
          <button className="secondary min-h-11 sm:w-auto">Search</button>
        </div>
        {query && (
          <Link href="/customers" className="quiet-link mt-3 inline-flex">
            Clear search
          </Link>
        )}
      </form>

      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-stone-950">
            {query ? "Search results" : "Your customers"}
          </h2>
          <p className="text-sm text-stone-600">
            {count ?? 0} {query ? "matching" : "active"} {(count ?? 0) === 1 ? "customer" : "customers"}
          </p>
        </div>
        <span className="text-xs font-medium text-stone-500">Sorted by name</span>
      </div>
      {!data?.length ? (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-white px-5 py-9">
          <h3 className="text-xl font-semibold">
            {query ? "No customer found" : "No customers yet"}
          </h3>
          <p className="mt-2 text-stone-600">
            {query ? "Try another spelling or phone number." : "Add a customer to track their money and empties in one place."}
          </p>
          {!query && <Link href="/customers/new" className="primary mt-5">Add your first customer</Link>}
        </div>
      ) : (
        <CustomerDirectoryCards>
          {data.map(customer => {
            const account = accountById.get(customer.id);
            const money = customer.money_owed?.amount ?? 0;
            const crates = account?.crates_owed ?? 0;
            const bottles = account?.bottles_owed ?? 0;
            const held = account?.held_entries ?? 0;
            return <CustomerDirectoryCard key={customer.id} name={customer.name} phone={customer.phone}
              subtitle={customer.business_name} href={"/customers/" + customer.id}
              balances={{ money, crates, bottles, held }} attention={customerHasOutstanding(money, crates, bottles, held)}/>;
          })}
        </CustomerDirectoryCards>
      )}
      <nav aria-label="Customer pages" className="mt-6 flex flex-wrap justify-between gap-3">
        {page > 1
          ? <Link href={pageUrl(page - 1)} className="secondary">← Previous</Link>
          : <span />}
        {(count ?? 0) > page * 30 && (
          <Link href={pageUrl(page + 1)} className="secondary">Next →</Link>
        )}
      </nav>
      <Link href="/customers/archived" className="quiet-link mt-6 inline-flex text-sm">
        View archived customers
      </Link>
    </div>
  );
}
