import { redirect } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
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

function Rows({ pieces }: { pieces: Piece[] }) {
  return <ul className="divide-y divide-[var(--rule)] border-t border-[var(--rule)] text-sm">
    {pieces.map((p, i) => <li key={i} className="flex justify-between gap-3 py-2">
      <span>{p.label}</span><strong className="shrink-0 tabular-nums">{p.quantity}</strong>
    </li>)}
  </ul>;
}

export function PilotOpeningReview({ businessId, data, error }: { businessId: string; data: unknown; error: boolean }) {
  if (!valid(data)) return <p role="status">Opening review isn’t available. Nothing was changed.</p>;
  const section = "rounded-xl border border-[var(--rule)] px-3.5 py-1";
  const summary = "flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-bold";
  return <section className="space-y-3 rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4 sm:p-5" aria-labelledby="pilot-opening-title">
    <header className="flex items-start gap-3">
      <span className="depot-identity-icon grid size-9 shrink-0 place-items-center rounded-xl"><CustomerIcon name="check" className="size-5"/></span>
      <div>
        <h2 id="pilot-opening-title" className="text-lg font-extrabold">Confirm opening stock</h2>
        <p className="text-sm text-[var(--review-muted)]">Check the saved figures against your depot. No need to enter them again.</p>
      </div>
    </header>
    {error && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">Couldn’t save this review. Check the latest figures and try again.</p>}
    {!data.countsMatch && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">The saved opening and current stock don’t match yet. Resolve the difference before confirming.</p>}
    <details className={section}>
      <summary className={summary}><span>Drinks in stock</span><span className="tabular-nums">{data.drinks.length}</span></summary>
      <ul className="divide-y divide-[var(--rule)] border-t border-[var(--rule)]">
        {data.drinks.map((d,i) => <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-2 text-sm">
          <strong>{d.drink}</strong><span className="tabular-nums">{d.full} {d.full===1?"crate":"crates"} · {d.loose} loose</span>
          <span className="text-xs text-[var(--review-muted)]">{formatNaira(d.cratePrice)} per crate</span>
        </li>)}
      </ul>
      {data.checkedZero>0 && <p className="pb-2 text-xs text-[var(--review-muted)]">{data.checkedZero} checked and found out of stock</p>}
    </details>
    <details className={section}>
      <summary className={summary}><span>Empties ready to use</span><span className="tabular-nums">{data.exactEmpties.length}</span></summary>
      {data.exactEmpties.length ? <Rows pieces={data.exactEmpties}/> : <p className="pb-2 text-sm">None posted.</p>}
    </details>
    {data.held.length>0 && <details className={section} open>
      <summary className={summary}><span>Empties held back</span><span className="tabular-nums">{data.held.length}</span></summary>
      <p className="pb-2 text-sm text-[var(--review-muted)]">These stay recorded separately and won’t count as swap stock.</p>
      <Rows pieces={data.held}/>
    </details>}
    {data.saved ? <p role="status" className="rounded-lg bg-[var(--surface-soft)] p-3 text-sm font-semibold">Opening review saved. Sales are still off.</p> : data.countsMatch &&
      <form action={confirmOpening.bind(null,businessId)} className="space-y-2">
        <input type="hidden" name="request" value={crypto.randomUUID()} />
        <input type="hidden" name="token" value={data.reviewToken} />
        <label className="m-0 flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="stock" required /> I checked the saved counts against what’s at the depot.</label>
        {data.held.length>0 && <label className="m-0 flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="held" required /> Keep the held empties separate from swap stock.</label>}
        <button type="submit" className="primary min-h-12 w-full">Save opening review</button>
        <p className="text-center text-xs text-[var(--review-muted)]">This does not turn on sales.</p>
      </form>}
  </section>;
}
