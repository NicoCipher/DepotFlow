import Link from "next/link";
import { notFound } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { isUuid } from "@/domain/ids";
import { formatNaira } from "@/domain/products";
import { readDepotCrateSellingPrices } from "@/domain/depot-crate-selling-prices";
import { getDepotPageSession, readDepotPageMemberships } from "@/lib/businesses/depot-page-session";
import { saveCrateSellingPrice } from "./actions";

const messages: Record<string, string> = {
  saved: "Selling price saved.",
  invalid: "Enter a positive whole naira amount in ₦50 steps.",
  stale: "This price changed while you were editing. Review the latest price before saving.",
  unknown: "Couldn’t confirm the change. Check the price below before trying again.",
};

export default async function ManageCrateSellingPrices({ params, searchParams }: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ q?: string; status?: string; pending?: string }>;
}) {
  const [{ businessId }, search] = await Promise.all([params, searchParams]);
  if (!isUuid(businessId)) notFound();
  const { user, authError, supabase } = await getDepotPageSession();
  if (authError || !user) notFound();
  const { data: memberships, error: membershipError } = await readDepotPageMemberships(supabase);
  const membership = memberships?.find(m => m.business_id === businessId &&
    m.member_kind === "owner" && m.business_status === "active");
  if (membershipError || !membership) notFound();

  const { data, error } = await supabase.rpc("owner_depot_crate_selling_prices", { p_business_id: businessId });
  if (error?.code === "42501") notFound();
  const prices = error ? null : readDepotCrateSellingPrices(data);
  const status = typeof search.status === "string" ? search.status : "";
  const query = typeof search.q === "string" ? search.q.trim().slice(0, 80) : "";
  const needles = query.toLocaleLowerCase("en-NG").split(/\s+/).filter(Boolean);
  const pending = search.pending === "1";
  const matches = prices?.filter(p => {
    if (pending && !p.needsFirstPrice) return false;
    const label = [p.name, p.size].filter(Boolean).join(" ").toLocaleLowerCase("en-NG");
    return needles.every(needle => label.includes(needle));
  });

  return <main className="mx-auto w-full max-w-2xl space-y-4 pb-10">
    <header>
      <Link href={"/businesses/" + businessId + "/stock"} className="depot-flow-control -ml-3 mb-1 w-fit">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Stock
      </Link>
      <p className="mb-1 text-sm font-semibold text-emerald-800">{membership.business_name}</p>
      <h1 className="font-extrabold">{pending ? "Set selling prices" : "Edit selling prices"}</h1>
      <p className="mt-2 text-sm text-[var(--review-muted)]">{pending ? "Save a crate price to make each drink available in Sales. Purchase costs stay unchanged." : "Full crate prices for drinks with a confirmed crate. Bottle and cost prices stay as they are."}</p>
    </header>
    {status && Object.hasOwn(messages, status) && (
      <p role={status === "saved" ? "status" : "alert"}
        className={"rounded-xl border p-3 text-sm font-semibold " + (status === "saved"
          ? "border-emerald-200 bg-emerald-50 text-emerald-950"
          : "border-amber-200 bg-amber-50 text-amber-950")}>{messages[status]}</p>
    )}
    {prices === null ? (
      <p role="status" className="rounded-xl border border-[var(--rule)] p-4 text-sm">Selling prices aren’t available right now.</p>
    ) : <>
      <form method="get" role="search" className="flex items-center gap-2">
        <label htmlFor="manage-crate-price-search" className="sr-only">Find a drink</label>
        {pending && <input type="hidden" name="pending" value="1" />}
        <input type="search" id="manage-crate-price-search" name="q" defaultValue={query} maxLength={80} placeholder="Search drinks" />
        <button type="submit" className="secondary min-h-12 shrink-0">Search</button>
      </form>
      {!matches?.length && <p role="status" className="rounded-xl border border-[var(--rule)] p-4 text-sm">
        {query ? "No drinks match that search." : pending ? "All caught up. No drinks need a first selling price." : "No returnable crate drinks are ready to price."}
      </p>}
      <ul className="space-y-2">
        {matches?.map((p) => (
          <li key={p.id}>
            <details open={pending && matches.length === 1} className="group rounded-xl border border-[var(--rule)] bg-[var(--surface)]">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 font-semibold">{p.name}{p.size ? " " + p.size : ""}</span>
                <span className="flex shrink-0 items-center gap-2 text-right text-sm">
                  <span><strong className="tabular-nums">{p.price === null || p.needsFirstPrice ? "Not set" : formatNaira(p.price)}</strong>
                    <span className="block text-xs text-[var(--review-muted)]">per crate</span></span>
                  <CustomerIcon name="chevron" className="size-4 group-open:rotate-90" />
                </span>
              </summary>
              <form action={saveCrateSellingPrice.bind(null, businessId, p.id)}
                className="flex flex-wrap items-end gap-2 border-t border-[var(--rule)] p-3">
                <input type="hidden" name="expectedPrice" value={p.price ?? ""} />
                <input type="hidden" name="revision" value={p.revision ?? ""} />
                <input type="hidden" name="q" value={query} />
                {pending && <input type="hidden" name="pending" value="1" />}
                <label className="m-0 min-w-32 flex-1 text-sm font-semibold">
                  New crate price (₦)
                  <input className="mt-1 block tabular-nums" name="price" inputMode="numeric" pattern="[1-9][0-9]{0,9}" maxLength={10} required />
                </label>
                <button type="submit" className="primary min-h-12 shrink-0">Save price</button>
              </form>
            </details>
          </li>
        ))}
      </ul>
    </>}
  </main>;
}
