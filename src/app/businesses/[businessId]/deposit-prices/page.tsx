import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { readDepotDepositPriceSettings } from "@/domain/depot-deposit-price-settings";
import { isUuid } from "@/domain/ids";
import { formatNaira } from "@/domain/products";
import { createClient } from "@/lib/supabase/server";
import { saveDepositPrice } from "./actions";

function PriceField({ name, label, value }: { name: string; label: string; value: number | null }) {
  return <label className="block min-w-0 text-sm font-bold">
    {label}
    <span className="mt-1.5 flex min-h-12 items-center gap-2 rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-3 focus-within:ring-2 focus-within:ring-[#307456]">
      <span aria-hidden="true" className="text-[var(--review-muted)]">₦</span>
      <input className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none" name={name} inputMode="numeric" pattern="[1-9][0-9]{0,9}" maxLength={10} defaultValue={value ?? ""} placeholder="Not set" />
    </span>
  </label>;
}
const savedPrice = (price: number | null) => price === null ? "Not set" : formatNaira(price);
const messages: Record<string, string> = {
  saved: "Deposit price saved.",
  stale: "Someone saved another price first. The latest prices are shown below. Try your change again.",
  packaging: "A crate configuration changed. Review it before saving another deposit price.",
  invalid: "Use a positive whole naira amount, or leave the price blank.",
  unknown: "Couldn’t confirm the save. Check what’s shown below before trying again.",
};
export default async function DepositPrices({ params, searchParams }: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  const [{ businessId },{ status }] = await Promise.all([params,searchParams]);
  if (!isUuid(businessId)) notFound();
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");
  const { data: memberships, error: memberError } = await supabase.rpc("list_my_businesses_for_setup");
  const depot = memberships?.find(m => m.business_id === businessId && m.member_kind === "owner" && (m.business_status === "setup" || m.business_status === "active"));
  if (memberError || !depot) notFound();
  const { data, error } = await supabase.rpc("owner_depot_deposit_price_settings", { p_business_id: businessId });
  if (error?.code === "42501") notFound();
  const settings = error ? null : readDepotDepositPriceSettings(data);
  const savedByCrate = new Map(settings?.crates.map(r => [r.crateTypeId, r]));
  const editor = "group rounded-2xl border border-[var(--rule)] bg-[var(--surface)]";
  const summary = "flex min-h-16 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 focus-visible:outline-2 [&::-webkit-details-marker]:hidden";
  return <main className="mx-auto max-w-2xl space-y-5 pb-10 pt-4">
    <header className="space-y-1">
      <Link href={`/businesses/${businessId}`} className="depot-flow-control -ml-3 w-fit">← Depot Home</Link>
      <p className="text-xs font-bold text-[#225b45]">{depot.business_name}</p>
      <h1 className="text-3xl font-extrabold tracking-tight">Deposit prices</h1>
      <p className="max-w-lg text-sm leading-6 text-[var(--review-muted)]">Set what customers pay when they take crates or bottles without bringing matching empties. These are separate from drink prices.</p>
    </header>
    {status && Object.hasOwn(messages,status) && <p role={status === "saved" ? "status" : "alert"} className={`rounded-xl border p-3 text-sm font-semibold ${status === "saved" ? "border-emerald-200 bg-emerald-50 text-emerald-950" : "border-amber-200 bg-amber-50 text-amber-950"}`}>{messages[status]}</p>}
    {!settings ? <p role="status" className="rounded-xl border border-[var(--rule)] p-4 text-sm">Deposit prices aren’t available right now. Nothing was changed.</p> :
      <>
        <p className="border-l-2 border-emerald-700/30 pl-3 text-sm leading-6 text-[var(--review-muted)]">Save each price when ready. A blank price means not set. Changes never change deposits already paid.</p>
        {settings.packagingChanged && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">A crate configuration changed. Review each affected price before taking deposits at checkout. If a crate is missing, ask DepotFlow to review it.</p>}
        <details className={editor}>
          <summary className={summary}>
            <span><strong className="block text-sm">One bottle</strong><span className="mt-1 block text-xs text-[var(--review-muted)]">When the bottle is missing</span></span>
            <span className="flex shrink-0 items-center gap-2 text-sm font-bold">{savedPrice(settings.bottleAmount)} <CustomerIcon name="chevron" className="size-4 group-open:rotate-90" /></span>
          </summary>
          <form action={saveDepositPrice.bind(null,businessId,"bottle")} className="space-y-3 border-t border-[var(--rule)] px-4 py-4">
            <input type="hidden" name="revision" value={settings.revision} />
            <PriceField name="bottle" label="Deposit per missing bottle" value={settings.bottleAmount} />
            <p className="text-xs text-[var(--review-muted)]">Leave blank to remove this price.</p>
            <button className="primary min-h-11 rounded-xl px-4 text-sm font-bold" type="submit">Save bottle price</button>
          </form>
        </details>
        <section className="space-y-2" aria-labelledby="deposit-crates">
          <h2 id="deposit-crates" className="text-lg font-extrabold">Crate deposits</h2>
          {!settings.availableCrates.length && <p className="rounded-xl border border-[var(--rule)] p-4 text-sm text-[var(--review-muted)]">No crate types are available for pricing yet.</p>}
          {settings.availableCrates.map(crate => {
            const current = savedByCrate.get(crate.id);
            const changed = Boolean(current && current.physicalIdentity !== crate.physicalIdentity);
            const full = changed ? null : current?.completeAmount ?? null;
            const crateOnly = changed ? null : current?.crateOnlyAmount ?? null;
            return <details key={crate.id} className={editor}>
              <summary className={summary}>
                <span className="flex min-w-0 items-center gap-3">
                  <span className="depot-focus-icon grid size-9 shrink-0 place-items-center rounded-lg"><CustomerIcon name="crate" className="size-5" /></span>
                  <span className="min-w-0"><strong className="block break-words text-sm">{crate.name}</strong><span className="mt-1 block text-xs text-[var(--review-muted)]">{crate.family} · {crate.pockets} pockets</span></span>
                </span>
                <span className="flex shrink-0 items-center gap-2 text-xs font-bold">{changed ? "Needs review" : full !== null ? savedPrice(full) + " full" : crateOnly !== null ? "Crate only set" : "Not set"} <CustomerIcon name="chevron" className="size-4 group-open:rotate-90" /></span>
              </summary>
              <form action={saveDepositPrice.bind(null,businessId,"crate")} className="space-y-3 border-t border-[var(--rule)] px-4 py-4">
                <input type="hidden" name="revision" value={settings.revision} />
                <input type="hidden" name="crate" value={crate.id} />
                <input type="hidden" name="fingerprint" value={crate.physicalIdentity} />
                {changed && <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-950">This crate changed. Its old prices were not carried over. Enter new prices or leave both blank to clear them.</p>}
                <div className="grid gap-3 sm:grid-cols-2">
                  <PriceField name="full" label="Crate with all its bottles" value={full} />
                  <PriceField name="crateOnly" label="Crate only, no bottles" value={crateOnly} />
                </div>
                {!changed && <p className="text-xs text-[var(--review-muted)]">Leave either price blank if it doesn’t apply.</p>}
                <button className="primary min-h-11 rounded-xl px-4 text-sm font-bold" type="submit">Save crate prices</button>
              </form>
            </details>;
          })}
        </section>
      </>}
  </main>;
}
