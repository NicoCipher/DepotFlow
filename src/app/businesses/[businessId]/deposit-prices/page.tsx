import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { readDepotDepositPriceSettings } from "@/domain/depot-deposit-price-settings";
import { isUuid } from "@/domain/ids";
import { formatNaira } from "@/domain/products";
import { createClient } from "@/lib/supabase/server";
import { saveDepositPrice } from "./actions";

function PriceField({ name, label, value }: { name: string; label: string; value: number | null }) {
  return <label className="m-0 min-w-0 text-sm font-semibold">
    <span className="flex min-h-9 items-end leading-[1.15]">{label}</span>
    <span className="mt-2 flex min-h-12 items-center rounded-xl border border-[var(--field-border)] bg-[var(--surface)] pl-3 focus-within:border-[#307456] focus-within:ring-2 focus-within:ring-[#307456]/35">
      <span aria-hidden="true" className="shrink-0 text-sm text-[var(--review-muted)]">₦</span>
      <input className="min-w-0 flex-1 rounded-xl border-0! bg-transparent! px-2! text-base font-semibold tabular-nums outline-none!" name={name} inputMode="numeric" pattern="[1-9][0-9]{0,9}" maxLength={10} defaultValue={value ?? ""} placeholder="Not set" />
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
  searchParams: Promise<{ status?: string; from?: string }>;
}) {
  const [{ businessId },{ status, from }] = await Promise.all([params,searchParams]);
  const fromCheckout = from === "checkout";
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
  const editor = "group overflow-hidden rounded-2xl border border-[var(--rule)] bg-[var(--surface)] open:border-[#6c9d86] open:shadow-sm";
  const summary = "flex min-h-16 cursor-pointer list-none items-center justify-between gap-2.5 px-3.5 py-3 focus-visible:outline-2 [&::-webkit-details-marker]:hidden";
  const saveClass = "primary w-full min-h-12 rounded-xl px-4 text-sm font-bold sm:w-auto";
  return <main className="mx-auto w-full max-w-2xl space-y-4 pb-10">
    <header>
      <Link href={`/businesses/${businessId}${fromCheckout?"/sales":""}`} className="depot-flow-control -ml-3 mb-2 w-fit"><CustomerIcon name="chevron" className="size-4 rotate-180"/> {fromCheckout?"Back to checkout":"Depot Home"}</Link>
      <div className="flex items-start gap-3 rounded-2xl bg-[#093e30] p-4 text-white sm:p-5">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/10 text-[#c1ebd5]"><CustomerIcon name="return" className="size-5"/></span>
        <div className="min-w-0">
          <p className="break-words text-xs font-semibold text-[#bce2ce]">{depot.business_name}</p>
          <h1 className="mt-0.5 text-[1.65rem] font-extrabold leading-tight tracking-tight text-white">Deposit prices</h1>
          <p className="mt-1.5 text-sm leading-5 text-[#d9eee3]">Set what you charge when customers don’t bring matching empties.</p>
        </div>
      </div>
    </header>
    {status && Object.hasOwn(messages,status) && <p role={status === "saved" ? "status" : "alert"} className={`rounded-xl border p-3 text-sm font-semibold ${status === "saved" ? "border-emerald-200 bg-emerald-50 text-emerald-950" : "border-amber-200 bg-amber-50 text-amber-950"}`}>{messages[status]}</p>}
    {!settings ? <p role="status" className="rounded-xl border border-[var(--rule)] p-4 text-sm">Deposit prices aren’t available right now. Nothing was changed.</p> :
      <>
        <p className="px-0.5 text-xs leading-5 text-[var(--review-muted)]">Applies to future deposits only. Leave a price blank if it doesn’t apply.</p>
        {settings.packagingChanged && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">A crate configuration changed. Review the affected prices before using those crates at checkout. If a crate is missing, ask DepotFlow to review it.</p>}
        <details className={editor}>
          <summary className={summary}>
            <span className="flex min-w-0 items-center gap-2.5"><span className="depot-identity-icon grid size-9 shrink-0 place-items-center rounded-xl"><CustomerIcon name="bottle" className="size-5"/></span><span><strong className="block text-sm">One bottle</strong><span className="mt-0.5 block text-xs text-[var(--review-muted)]">When only a bottle is missing</span></span></span>
            <span className="flex shrink-0 items-center gap-2 text-sm font-bold">{savedPrice(settings.bottleAmount)} <CustomerIcon name="chevron" className="size-4 group-open:rotate-90" /></span>
          </summary>
          <form action={saveDepositPrice.bind(null,businessId,"bottle")} className="space-y-3 border-t border-[var(--rule)] bg-[var(--surface-soft)] px-3.5 py-4">
            <input type="hidden" name="revision" value={settings.revision} />
            {fromCheckout && <input type="hidden" name="from_checkout" value="yes" />}
            <PriceField name="bottle" label="Deposit per missing bottle" value={settings.bottleAmount} />
            <button className={saveClass} type="submit">Save bottle price</button>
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
                  <span className="depot-identity-icon grid size-9 shrink-0 place-items-center rounded-xl"><CustomerIcon name="crate" className="size-5" /></span>
                  <span className="min-w-0"><strong className="block break-words text-sm">{crate.name}</strong><span className="mt-1 block text-xs text-[var(--review-muted)]">{crate.family} · {crate.pockets} pockets</span></span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5 text-xs font-bold"><span className={`rounded-full px-2 py-1 ${changed ? "bg-amber-100 text-amber-950" : full !== null || crateOnly !== null ? "depot-identity-icon" : "bg-[var(--surface-soft)] text-[var(--review-muted)]"}`}>{changed ? "Needs review" : full !== null ? savedPrice(full) + " full" : crateOnly !== null ? savedPrice(crateOnly) + " crate only" : "Not set"}</span> <CustomerIcon name="chevron" className="size-4 group-open:rotate-90" /></span>
              </summary>
              <form action={saveDepositPrice.bind(null,businessId,"crate")} className="space-y-3 border-t border-[var(--rule)] bg-[var(--surface-soft)] px-3.5 py-4">
                <input type="hidden" name="revision" value={settings.revision} />
            {fromCheckout && <input type="hidden" name="from_checkout" value="yes" />}
                <input type="hidden" name="crate" value={crate.id} />
                <input type="hidden" name="fingerprint" value={crate.physicalIdentity} />
                {changed && <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-950">This crate changed. Its old prices were not carried over. Enter new prices or leave both blank to clear them.</p>}
                <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                  <PriceField name="full" label="Crate + all bottles" value={full} />
                  <PriceField name="crateOnly" label="Crate only" value={crateOnly} />
                </div>
                <button className={saveClass} type="submit">Save crate prices</button>
              </form>
            </details>;
          })}
        </section>
      </>}
  </main>;
}
