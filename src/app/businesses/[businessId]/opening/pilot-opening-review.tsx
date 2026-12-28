import { redirect } from "next/navigation";
import { CustomerIcon, type CustomerIconName } from "@/components/customer-icon";
import { isUuid } from "@/domain/ids";
import { formatNaira } from "@/domain/products";
import { createClient } from "@/lib/supabase/server";

type Piece = { kind: "bottle" | "crate" | "complete"; label: string; quantity: number };
type Drink = { drink: string; bottles: number; pack: number; full: number; loose: number; cratePrice: number };
type OpeningReview = { countsMatch: boolean; saved: boolean; reviewToken: string; drinks: Drink[]; exactEmpties: Piece[]; held: Piece[]; checkedZero: number };

const object = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object" && !Array.isArray(v));
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const piece = (v: unknown): v is Piece => object(v) && ["bottle","crate","complete"].includes(String(v.kind))
  && typeof v.label === "string" && count(v.quantity);
const drink = (v: unknown): v is Drink => object(v) && typeof v.drink === "string" && count(v.bottles)
  && count(v.pack) && v.pack > 0 && count(v.full) && count(v.loose) && v.full*v.pack+v.loose===v.bottles && count(v.cratePrice);
function valid(v: unknown): v is OpeningReview {
  return object(v) && typeof v.countsMatch === "boolean" && typeof v.saved === "boolean"
    && typeof v.reviewToken === "string" && /^[a-f0-9]{64}$/.test(v.reviewToken) && count(v.checkedZero)
    && Array.isArray(v.drinks) && v.drinks.every(drink) && Array.isArray(v.exactEmpties) && v.exactEmpties.every(piece)
    && Array.isArray(v.held) && v.held.every(piece);
}
async function confirmOpening(businessId: string, form: FormData) {
  "use server";
  if (!isUuid(businessId)) return;
  const back = `/businesses/${businessId}/opening?view=drafts`;
  const request = form.get("request");
  const token = form.get("token");
  if (typeof request !== "string" || !isUuid(request) || typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))
    redirect(back + "&review=retry");
  const supabase = await createClient();
  const { error } = await supabase.rpc("review_depot_pilot_opening", { p_depot: businessId,
    p_request: request,p_token: token,p_stock_checked: form.has("stock"),p_keep_held_separate: form.has("held") });
  redirect(error ? back + "&review=retry" : back);
}

function unitCount(n: number, singular: string, plural = singular + "s") {
  return `${n} ${n === 1 ? singular : plural}`;
}

function Rows({ pieces }: { pieces: Piece[] }) {
  return <ul className="divide-y divide-[var(--rule)] border-t border-[var(--rule)] px-3.5 text-sm">
    {pieces.map((p, i) => <li key={i} className="flex items-baseline justify-between gap-3 py-2">
      <span className="min-w-0 break-words">{p.label}</span>
      <strong className="shrink-0 tabular-nums">{unitCount(p.quantity, p.kind==="complete"?"set":p.kind)}</strong>
    </li>)}
  </ul>;
}

function ReviewSectionTitle({ icon, title, countText, held = false }: {
  icon: CustomerIconName; title: string; countText: string; held?: boolean;
}) {
  return <summary className="grid min-h-14 cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl px-3.5 py-2 focus-visible:outline-2 [&::-webkit-details-marker]:hidden">
    <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${held?"bg-amber-100 text-amber-900":"depot-identity-icon"}`}>
      <CustomerIcon name={icon} className="size-[1.1rem]"/>
    </span>
    <span className="min-w-0"><strong className="block text-sm">{title}</strong><span className="block text-xs font-medium text-[var(--review-muted)]">{countText}</span></span>
    <CustomerIcon name="chevron" className="size-4 text-[var(--review-muted)] group-open:rotate-90"/>
  </summary>;
}

export function PilotOpeningReview({ businessId, data, error }: { businessId: string; data: unknown; error: boolean }) {
  if (!valid(data)) return <p role="status">Opening review isn’t available. Nothing was changed.</p>;
  const section = "group min-w-0 rounded-xl border border-[var(--rule)] bg-[var(--surface)]";
  return <section className="overflow-hidden rounded-2xl border border-[var(--rule)] bg-[var(--surface)]" aria-labelledby="pilot-opening-title">
    <header className="border-b border-[var(--rule)] bg-[var(--surface-soft)] px-4 py-4 sm:px-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--identity-accent)]"><CustomerIcon name="clipboard" className="size-4"/> Final setup check</p>
        <span className="rounded-full border border-[var(--rule)] bg-[var(--surface)] px-2.5 py-1 text-xs font-bold">Sales off</span>
      </div>
      <h2 id="pilot-opening-title" className="text-[1.45rem] leading-tight font-extrabold tracking-tight">Confirm opening stock</h2>
      <p className="mt-1 text-sm leading-5 text-[var(--review-muted)]">Compare the saved counts with what’s at the depot. No need to type them again.</p>
    </header>
    <div className="grid gap-2.5 px-4 py-3.5 sm:px-5">
      {error && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">Review not saved. Check the figures below and try again.</p>}
      {!data.countsMatch && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950"><strong className="block">Check the opening figures</strong>The saved figures don’t match the depot’s records yet. Don’t save or re-enter them until the difference is checked.</p>}
      <details className={section}>
        <ReviewSectionTitle icon="bottle" title="Drinks in stock" countText={[
          unitCount(data.drinks.length,"drink"),
          ...(data.checkedZero ? [`${data.checkedZero} checked, none in stock`] : []),
        ].join(" · ")}/>
        <ul className="divide-y divide-[var(--rule)] border-t border-[var(--rule)] px-3.5">
          {data.drinks.map((d,i) => <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 py-2 text-sm">
            <strong className="break-words">{d.drink}</strong><span className="text-right tabular-nums">{d.full ? unitCount(d.full,"crate") : ""}{d.full && d.loose ? " + " : ""}{d.loose ? unitCount(d.loose,"loose bottle") : ""}</span>
            <span className="text-xs text-[var(--review-muted)]">{formatNaira(d.cratePrice)} per crate</span>
          </li>)}
        </ul>
      </details>
      <details className={section}>
        <ReviewSectionTitle icon="crate" title="Empties ready to use" countText={data.exactEmpties.length ? unitCount(data.exactEmpties.length,"type") : "None posted"}/>
        {data.exactEmpties.length>0 && <Rows pieces={data.exactEmpties}/>}
      </details>
      {data.held.length>0 && <details className={`${section} border-amber-200`} open>
        <ReviewSectionTitle icon="attention" title="Empties held back" countText={`${unitCount(data.held.length,"type")} · Not used for swaps`} held/>
        <Rows pieces={data.held}/>
      </details>}
    </div>
    {data.saved ? <p role="status" className="flex items-start gap-2 border-t border-[var(--rule)] bg-[var(--surface-soft)] px-4 py-3 text-sm font-bold sm:px-5">
      <CustomerIcon name="check" className="size-5 shrink-0 text-[var(--identity-accent)]"/> Opening review saved. Sales are still off.
    </p> : data.countsMatch &&
      <form action={confirmOpening.bind(null,businessId)} className="space-y-2 border-t border-[var(--rule)] bg-[var(--surface-soft)] px-4 py-3.5 sm:px-5">
        <input type="hidden" name="request" value={crypto.randomUUID()} />
        <input type="hidden" name="token" value={data.reviewToken} />
        <p className="text-xs font-extrabold text-[var(--review-muted)]">Before you save</p>
        <label className="m-0 block min-h-10 rounded-lg border border-[var(--rule)] bg-[var(--surface)] px-2.5 py-2 text-sm">
          <span className="flex items-start gap-2"><input className="mt-0.5 shrink-0" type="checkbox" name="stock" required /><span>I checked the counts against what’s at the depot.</span></span>
        </label>
        {data.held.length>0 && <label className="m-0 block min-h-10 rounded-lg border border-[var(--rule)] bg-[var(--surface)] px-2.5 py-2 text-sm">
          <span className="flex items-start gap-2"><input className="mt-0.5 shrink-0" type="checkbox" name="held" required /><span>Keep the held empties out of swaps.</span></span>
        </label>}
        <button type="submit" className="primary mt-1 min-h-12 w-full">Save opening review</button>
        <p className="text-center text-xs text-[var(--review-muted)]">Saving won’t turn on sales.</p>
      </form>}
  </section>;
}
