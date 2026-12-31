import Link from "next/link";
import { CustomerIcon } from "@/components/customer-icon";
import type { DepotDepositPriceSettings } from "@/domain/depot-deposit-price-settings";
import { formatNaira } from "@/domain/products";

function PriceField({ name, label, value }: { name: string; label: string; value: number | null }) {
  return <label className="m-0 min-w-0 text-sm font-semibold">
    <span className="flex min-h-8 items-end leading-[1.15]">{label}</span>
    <span className="mt-1 flex min-h-11 items-center rounded-xl border border-[var(--field-border)] bg-[var(--surface)] pl-3 focus-within:border-[#307456] focus-within:ring-2 focus-within:ring-[#307456]/35">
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
  fixed: "Set a bottle price and a positive crate-only price first.",
};
export function DepotDepositPricesView({businessId,depotName,settings,status,savePriceAction}:{
  businessId:string; depotName:string; settings:DepotDepositPriceSettings|null; status?:string;
  savePriceAction:(businessId:string, kind:"bottle"|"crate", form:FormData)=>Promise<void>;
}) {
  const savedByCrate = new Map(settings?.crates.map(r => [r.crateTypeId, r]));
  const editor = "group border-b border-[var(--rule)] open:bg-[var(--surface-soft)]";
  const summary = "grid min-h-14 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 px-1 py-2.5 focus-visible:outline-2 [&::-webkit-details-marker]:hidden";
  const saveClass = "primary w-full min-h-12 rounded-xl px-4 text-sm font-bold sm:w-auto";
  return <main className="mx-auto w-full max-w-xl space-y-4 px-1 pb-10">
    <header>
      <Link href={`/businesses/${businessId}`} className="depot-flow-control -ml-3 mb-2 w-fit"><CustomerIcon name="chevron" className="size-4 rotate-180"/> Depot Home</Link>
      <div className="mt-1 flex items-center gap-3">
        <span className="depot-identity-icon grid size-10 shrink-0 place-items-center rounded-xl"><CustomerIcon name="deposit-return" className="size-5" /></span>
        <div className="min-w-0">
          <p className="break-words text-xs font-semibold text-[var(--review-muted)]">{depotName}</p>
          <h1 className="text-2xl font-extrabold leading-tight tracking-tight">Deposit prices</h1>
        </div>
      </div>
      <p className="mt-2 text-sm text-[var(--review-muted)]">When matching empties don’t come back. Applies to future sales only.</p>
    </header>
    {status && Object.hasOwn(messages,status) && <p role={status === "saved" ? "status" : "alert"} className={`rounded-xl border p-3 text-sm font-semibold ${status === "saved" ? "border-emerald-200 bg-emerald-50 text-emerald-950" : "border-amber-200 bg-amber-50 text-amber-950"}`}>{messages[status]}</p>}
    {!settings ? <p role="status" className="rounded-xl border border-[var(--rule)] p-4 text-sm">Deposit prices aren’t available right now. Nothing was changed.</p> :
      <>
        <p className="px-0.5 text-xs leading-5 text-[var(--review-muted)]">Leave a price blank if it doesn’t apply.</p>
        {settings.packagingChanged && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">A crate configuration changed. Review the affected prices before using those crates at checkout. If a crate is missing, ask DepotFlow to review it.</p>}
        <details className={editor}>
          <summary className={summary}>
            <span className="flex min-w-0 items-center gap-2.5"><span className="grid size-8 shrink-0 place-items-center text-[var(--review-muted)]"><CustomerIcon name="bottle" className="size-5"/></span><span><strong className="block text-sm">One bottle</strong><span className="mt-0.5 block text-xs text-[var(--review-muted)]">When only a bottle is missing</span></span></span>
            <span className="flex shrink-0 items-center gap-2 text-sm font-bold">{savedPrice(settings.bottleAmount)} <CustomerIcon name="chevron" className="size-4 group-open:rotate-90" /></span>
          </summary>
          <form action={savePriceAction.bind(null,businessId,"bottle")} className="space-y-3 border-t border-[var(--rule)] px-2 py-3">
            <input type="hidden" name="revision" value={settings.revision} />
            <PriceField name="bottle" label="Deposit per missing bottle" value={settings.bottleAmount} />
            <button className={saveClass} type="submit">Save bottle price</button>
          </form>
        </details>
        <section className="space-y-0.5" aria-labelledby="deposit-crates">
          <h2 id="deposit-crates" className="mb-2 text-lg font-extrabold">Crate deposits</h2>
          {!settings.availableCrates.length && <p className="rounded-xl border border-[var(--rule)] p-4 text-sm text-[var(--review-muted)]">No crate types are available for pricing yet.</p>}
          {settings.availableCrates.map(crate => {
            const current = savedByCrate.get(crate.id);
            const changed = Boolean(current && current.physicalIdentity !== crate.physicalIdentity);
            const full = changed ? null : current?.completeAmount ?? null;
            const crateOnly = changed ? null : current?.crateOnlyAmount ?? null;
            return <details key={crate.id} className={editor}>
              <summary className={summary}>
                <span className="flex min-w-0 items-center gap-3">
                  <span className="grid size-8 shrink-0 place-items-center text-[var(--review-muted)]"><CustomerIcon name="crate" className="size-5" /></span>
                  <span className="min-w-0"><strong className="block break-words text-sm">{crate.name}</strong><span className="mt-1 block text-xs text-[var(--review-muted)]">{crate.family} · {crate.pockets} pockets</span></span>
                </span>
                <CustomerIcon name="chevron" className="size-4 text-[var(--review-muted)] group-open:rotate-90" />
                <span className="col-span-2 ml-11 mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--review-muted)]">
                  {changed ? <strong className="text-[#985313] dark:text-[#f4bf76]">Needs review</strong> :
                    full === null && crateOnly === null ? <span>Not set</span> : <>
                      <span>Full set <strong className="font-semibold tabular-nums text-[var(--fg)]">{savedPrice(full)}</strong></span>
                      <span>Crate only <strong className="font-semibold tabular-nums text-[var(--fg)]">{savedPrice(crateOnly)}</strong></span>
                    </>}
                </span>
              </summary>
              <form action={savePriceAction.bind(null,businessId,"crate")} className="space-y-3 border-t border-[var(--rule)] px-2 py-3">
                <input type="hidden" name="revision" value={settings.revision} />
                <input type="hidden" name="crate" value={crate.id} />
                <input type="hidden" name="fingerprint" value={crate.physicalIdentity} />
                {changed && <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-950">This crate changed. Its old prices were not carried over. Enter new prices or leave both blank to clear them.</p>}
                <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                  <PriceField name="full" label="Custom full-set price" value={full} />
                  <PriceField name="crateOnly" label="Crate only" value={crateOnly} />
                </div>
                <p className="text-xs leading-5 text-[var(--review-muted)]">Standard full-set deposit = crate-only price + {crate.pockets} × saved bottle price. Save a custom price if you need a different full-set amount. Saved full-set prices don’t automatically change when you edit the bottle price.</p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <button className={saveClass} type="submit" name="priceMode" value="fixed" formNoValidate disabled={settings.bottleAmount === null}>Save standard price</button>
                  <button className="min-h-12 rounded-xl border border-[var(--rule)] px-4 text-sm font-bold" type="submit" name="priceMode" value="custom">Save custom price</button>
                </div>
              </form>
            </details>;
          })}
        </section>
      </>}
  </main>;
}
