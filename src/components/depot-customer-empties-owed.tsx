import type { SupabaseClient } from "@supabase/supabase-js";
import { packingAccountRpc } from "@/domain/packing-account-access";
import { readPackingAccount, type PackingCursor } from "@/domain/packing-account-summary";
import { canWriteOriginalCheckoutRehearsal } from "@/domain/original-checkout-rehearsal";
import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import { type ReactNode } from "react";
import { CustomerAccountBalances, CustomerBalanceDetail } from "@/components/customer-account-ui";
import { CustomerPickupSettlement } from "@/components/customer-pickup-settlement";
import { readCustomerPickupHistory } from "@/domain/customer-return-history";
import { formatBusinessDate } from "@/domain/sales";
import { customerEmptiesRpc } from "@/lib/depot/customer-empties-access";

const maxRows = 200;
const number = new Intl.NumberFormat("en-NG");

export async function DepotCustomerEmptiesOwed({ businessId, customerId, initiallyOpen = false, account = false, includeHistory = false, packingRehearsal = false, packingAfter = null, packingSale, overview }: {
  businessId: string;
  customerId: string;
  initiallyOpen?: boolean;
  account?: boolean;
  includeHistory?: boolean;
  packingRehearsal?: boolean;
  packingAfter?: PackingCursor | null;
  packingSale?: string | null;
  overview?: { money: number | null; moneyUnavailable?: boolean; moneyDetails?: ReactNode };
}) {
  const supabase = await createClient();
  const canPreviewPacking=packingRehearsal&&canWriteOriginalCheckoutRehearsal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
    process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.GITHUB_ACTIONS,process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,businessId);
  const packingRpc=packingAccountRpc(businessId,process.env.DEPOTFLOW_PACKING_ACCOUNT_DEPOT,canPreviewPacking);
  const [bottles, crates, intakeHistory, packingRead] = await Promise.all([
    supabase.from("bottle_obligations").select("bottle_type,quantity")
      .filter("business_id", "eq", businessId).eq("customer_id", customerId)
      .gt("quantity", 0).order("bottle_type").limit(maxRows + 1),
    supabase.from("crate_obligations")
      .select("crate_type_id,crate_type,quantity,crate_types!crate_obligations_crate_type_id_fkey(name,pocket_count)")
      .filter("business_id", "eq", businessId).eq("customer_id", customerId)
      .gt("quantity", 0).order("crate_type_id").limit(maxRows + 1),
    includeHistory ? customerEmptiesRpc(supabase)("owner_customer_empty_intakes", {
      p_business_id: businessId, p_customer_id: customerId,
    }) : null,
    packingRpc ? (supabase as SupabaseClient).rpc(packingRpc,{
      p_business:businessId,p_customer:customerId,
      ...(packingAfter ? {p_after_at:packingAfter.at,p_after_sale:packingAfter.saleId,p_after_type:packingAfter.crateTypeId} : {}),
    }) : null,
  ]);
  const packing=packingRpc && packingRead && !packingRead.error ? readPackingAccount(packingRead.data, packingAfter)
    : packingRpc ? null : {loans:[],total:0,outstandingLoans:0,next:null};

  if (bottles.error || crates.error || !bottles.data || !crates.data ||
      bottles.data.length > maxRows || crates.data.length > maxRows) {
    if (overview) return <div className="space-y-2">
      <CustomerAccountBalances money={overview.money} moneyUnavailable={overview.moneyUnavailable} crates={null} bottles={null}
        breakdown={{money: overview.moneyDetails}}/>
      <p role="status" className="text-sm text-[var(--review-muted)]">The full empties balance couldn’t load. Don’t treat it as zero.</p>
    </div>;
    if (account) return <CustomerBalanceDetail icon="crate" label="Empties owed" value="Unavailable">
      The full empties balance couldn’t load. Don’t treat it as zero.
    </CustomerBalanceDetail>;
    return <p role="status" className="rounded-xl border border-stone-200 p-3 text-sm text-stone-700">
      The full empties balance couldn’t load. Don’t treat it as zero.
    </p>;
  }

  const totalBottles = bottles.data.reduce((sum, row) => sum + row.quantity, 0);
  const totalCrates = packing ? crates.data.reduce((sum, row) => sum + row.quantity, packing.total) : null;
  const history = intakeHistory && !intakeHistory.error ? readCustomerPickupHistory(intakeHistory.data) : null;
  const lastLinked = history?.find(pickup => pickup.linkedSettlement);
  const historyUnavailable = includeHistory && history === null;
  const hasDebt = totalBottles > 0 || (totalCrates ?? 0) > 0;
  const packingUnavailable = !packing;
  if (!account && !hasDebt && !packingUnavailable) return null;
  const hasBreakdown = hasDebt || packingUnavailable || Boolean(lastLinked) || historyUnavailable || Boolean(history?.length);
  const summary = [
    totalBottles && `${number.format(totalBottles)} ${totalBottles === 1 ? "bottle" : "bottles"}`,
    totalCrates && `${number.format(totalCrates)} ${totalCrates === 1 ? "crate" : "crates"}`,
  ].filter(Boolean).join(" · ");

  const bottlesDetails = bottles.data.length > 0 && <section aria-label="Bottles owed">
        <h3 className="text-xs font-semibold text-[var(--review-muted)]">Bottles owed</h3>
        <ul className="divide-y divide-[var(--rule)]">
          {bottles.data.map(row => <li key={row.bottle_type} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="break-words">{row.bottle_type}</span><strong className="tabular-nums">{number.format(row.quantity)}</strong>
          </li>)}
        </ul>
      </section>;
  function packingPageHref(cursor: PackingCursor | null) {
    const query = new URLSearchParams();
    if (canPreviewPacking) query.set("packingAccount", "1");
    if (packingSale) query.set("packingSale", packingSale);
    if (cursor) {
      query.set("packingAt", cursor.at);
      query.set("packingAfterSale", cursor.saleId);
      query.set("packingAfterType", cursor.crateTypeId);
    }
    return `/businesses/${businessId}/customers/${customerId}/returns${query.size ? "?" + query : ""}#customer-crates-owed`;
  }
  const cratesDetails = packing && totalCrates !== null && totalCrates > 0 && <section id="customer-crates-owed" aria-label="Crates owed" data-crates-owed={totalCrates}>
        <h3 className="text-xs font-semibold text-[var(--review-muted)]">Crates owed</h3>
        <ul className="divide-y divide-[var(--rule)]">
          {packing.loans.map(row => <li key={row.saleId+":"+row.crateTypeId} data-packing-sale={row.saleId} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="break-words">{row.name} · Carry crate</span>
            <strong className="tabular-nums">{number.format(row.quantityOwed)}</strong>
          </li>)}
          {crates.data.map(row => <li key={row.crate_type_id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="break-words">{row.crate_types?.pocket_count ? `${row.crate_types.name} · ${row.crate_types.pocket_count} pockets` : row.crate_types?.name ?? row.crate_type ?? "Crate type not recorded"}</span>
            <strong className="tabular-nums">{number.format(row.quantity)}</strong>
          </li>)}
        </ul>
        {(packing.next || packingAfter) && <nav aria-label="Carry-crate balance pages" className="flex flex-wrap gap-x-4">
          {packingAfter && <Link className="depot-flow-control min-h-11 text-sm underline" prefetch={false} href={packingPageHref(null)}>First carry crates</Link>}
          {packing.next && <Link className="depot-flow-control min-h-11 text-sm underline" prefetch={false} href={packingPageHref(packing.next)}>More carry crates</Link>}
        </nav>}
      </section>;
  const packingNotice = packingUnavailable && <p role="status" className="text-sm text-[var(--review-muted)]">Carry-crate balances couldn’t load. Don’t treat the crate total as zero.</p>;
  const returnHistory = <>
      {lastLinked?.linkedSettlement && <section aria-label="Settled with an earlier pickup" className="space-y-1">
        <h3 className="text-xs font-semibold text-[var(--review-muted)]">
          Saved pickup · {formatBusinessDate(lastLinked.businessDate)}
        </h3>
        <CustomerPickupSettlement businessId={businessId} settlement={lastLinked.linkedSettlement}/>
      </section>}
      {historyUnavailable && <p role="status">Pickup history couldn’t load.</p>}
      {Boolean(history?.length) && <Link className="depot-flow-control min-h-11 text-sm underline underline-offset-2"
        href={`/businesses/${businessId}/customers/${customerId}/returns/receive?view=history#previous-returns`}>Previous returns</Link>}
  </>;
  if (overview) return <div className="space-y-2">
    <CustomerAccountBalances money={overview.money} moneyUnavailable={overview.moneyUnavailable}
      crates={totalCrates} bottles={totalBottles}
      breakdown={{money: overview.moneyDetails, crate: cratesDetails, bottle: bottlesDetails}}/>
    {packingNotice}
    {(lastLinked || historyUnavailable || Boolean(history?.length)) && returnHistory}
  </div>;

  return <CustomerBalanceDetail icon="crate" label="Empties owed" initiallyOpen={initiallyOpen}
    value={packingUnavailable ? "Crate total unavailable" : hasDebt ? summary : "No empties owed"}>
    {hasBreakdown && <>{bottlesDetails}{cratesDetails}{packingNotice}{returnHistory}</>}
  </CustomerBalanceDetail>;
}
