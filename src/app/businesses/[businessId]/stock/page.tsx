import { DepotLaunchMeter } from "@/components/depot-launch-progress";
import { depotLaunchProgress } from "@/domain/depot-launch-progress";
import { OwnerEmptyReturnCard } from "@/components/owner-empty-return-card";
import { parseOwnerEmptyReturnHandoff } from "@/domain/owner-empty-returns";
import { OwnerStartingStockCard } from "@/components/owner-starting-stock-card";
import { parseOwnerStartingStock } from "@/domain/owner-starting-stock";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { SetupOpeningStockForm } from "@/components/setup-opening-stock-form";
import { parseBulkDrinkCounts } from "@/domain/depot-bulk-counts";
import { countedDepotStock } from "@/domain/depot-counted-stock";
import { parseSharedDrinkSelection } from "@/domain/depot-drink-draft";
import { isUuid } from "@/domain/ids";
import { businessDateInLagos } from "@/domain/opening-business-date";
import { loadOwnerAssortment } from "@/lib/businesses/setup";
import { depotSalesAvailable } from "@/lib/businesses/sales-availability";
import { createClient } from "@/lib/supabase/server";

type Line = { kind: "drink" | "crate" | "bottle"; resource: string };

export default async function NewDepotStockPage({
  params,
}: {
  params: Promise<{ businessId: string }>;
}) {
  const { businessId } = await params;
  if (!isUuid(businessId)) notFound();

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) notFound();
  const { data: businesses, error: listError } =
    await supabase.rpc("list_my_businesses_for_setup");
  const business = businesses?.find((item) =>
    item.business_id === businessId &&
    item.member_kind === "owner" &&
    ["setup", "active"].includes(item.business_status)
  );
  if (listError || !business) notFound();

  if (business.business_status === "active") {
    const [{ data: canReceive, error: receiveGateError }, productsResult, emptiesResult, bottleStock, crateTypes, canSell] =
      await Promise.all([
        supabase.rpc("can_receive_business_stock", { p_business_id: businessId }),
        supabase.from("products")
          .select("id,business_id,name,size,bottles_per_crate,crate_type_id,stock!stock_product_id_fkey(total_bottles)")
          .eq("business_id", businessId).eq("is_active", true)
          .order("name").order("id"),
        supabase.from("empty_crate_stock")
          .select("business_id,crate_type_id,crate_type,quantity").order("crate_type")
          .eq("business_id", businessId),
        supabase.from("empty_bottle_stock").select("business_id,bottle_type,quantity").eq("business_id",businessId).order("bottle_type"),
        supabase.from("crate_types").select("id,business_id,pocket_count").eq("business_id",businessId),
        depotSalesAvailable(supabase, businessId),
      ]);
    if (receiveGateError || productsResult.error || emptiesResult.error || bottleStock.error || crateTypes.error ||
        productsResult.data?.some((p) => p.business_id !== businessId) ||
        emptiesResult.data?.some((e) => e.business_id !== businessId) ||
        bottleStock.data?.some((e) => e.business_id !== businessId) ||
        crateTypes.data?.some((e) => e.business_id !== businessId)) {
      throw new Error("Could not verify this depot's current stock.");
    }
    const cratePockets=new Map((crateTypes.data??[]).map(row=>[row.id,row.pocket_count]));
    const emptyCrates=(emptiesResult.data??[]).filter(row=>row.quantity>0);
    const bottleRows=(bottleStock.data??[]).filter(row=>row.quantity>0);
    const cataloguePrefix="catalogue-bottle:";
    const catalogueIds=Array.from(new Set(bottleRows
      .filter(row=>row.bottle_type.startsWith(cataloguePrefix))
      .map(row=>row.bottle_type.slice(cataloguePrefix.length)).filter(isUuid)));
    const names=new Map<string,string>();
    for(let i=0;i<catalogueIds.length;i+=100) {
      const {data,error}=await supabase.from("product_catalogue").select("id,name").in("id",catalogueIds.slice(i,i+100));
      if(error) throw new Error("Could not verify the names of returned bottles.");
      for(const item of data??[]) names.set(item.id,item.name);
    }
    const visibleBottleName=(key:string)=>key.startsWith(cataloguePrefix)
      ? names.get(key.slice(cataloguePrefix.length))??"Unverified bottle type"
      : isUuid(key)?"Unverified bottle type":key;
    const visibleCrateName=(name:string|null)=>!name||isUuid(name)?"Unverified crate type":name;
    return (
      <section className="mx-auto w-full max-w-2xl space-y-5 pb-8">
        <Link href={`/businesses/${businessId}`} className="quiet-link">← Depot Home</Link>
        <header className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-widest text-emerald-800">
            {business.business_name} · Inventory
          </p>
          <h1 className="text-2xl font-extrabold text-stone-950">Current stock</h1>
          <p className="text-sm leading-6 text-stone-600">
            Drinks, empty crates and empty bottles recorded for this depot.
          </p>
        </header>
        <div className="flex flex-wrap gap-2">
          {canSell && (
            <Link href={`/businesses/${businessId}/sales`} className="primary min-h-11 inline-flex items-center px-4">
              Record a sale
            </Link>
          )}
          <Link href={`/businesses/${businessId}/customers`} className="secondary min-h-11 inline-flex items-center px-4">
            Customers
          </Link>
        </div>
        {!canReceive && (
          <p className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-sm text-stone-700">
            Stock receiving is not enabled yet. Current stock is viewable, but no receiving transaction can be saved.
          </p>
        )}
        {productsResult.data?.length ? (
          <ul className="divide-y divide-stone-200 rounded-2xl border border-stone-200 bg-white">
            {productsResult.data.map((product) => {
              const stock = product.stock?.total_bottles ?? 0;
              return (
                <li key={product.id} className="flex items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <strong className="block break-words">{product.name} {product.size}</strong>
                    <p className="mt-1 text-sm text-stone-600">
                      {stock.toLocaleString("en-NG")} bottles · {product.bottles_per_crate} per crate
                    </p>
                  </div>
                  {canReceive ? (
                    <Link href={`/businesses/${businessId}/stock/receive/${product.id}`}
                      className="secondary min-h-11 shrink-0 text-xs">Receive</Link>
                  ) : (
                    <span className="text-xs text-stone-500">Locked</span>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="rounded-xl border border-stone-200 p-4 text-sm text-stone-600">
            No active drinks are configured for this depot.
          </p>
        )}
        <section aria-labelledby="return-stock" className="space-y-3">
          <h2 id="return-stock" className="text-lg font-bold text-stone-950">Empty stock</h2>
          {emptyCrates.length>0 || bottleRows.length>0 ? <div className="grid gap-3 sm:grid-cols-2">
            {emptyCrates.length>0 && <section className="rounded-2xl border border-stone-200 p-4">
              <h3 className="pb-2 font-semibold">Empty crates</h3>
              <ul className="divide-y divide-stone-100">
                {emptyCrates.map(row=><li key={row.crate_type_id} className="flex justify-between gap-3 py-2 text-sm">
                  <span>{visibleCrateName(row.crate_type)}{cratePockets.get(row.crate_type_id) ? ` · ${cratePockets.get(row.crate_type_id)} pockets` : ""}</span>
                  <span className="shrink-0 tabular-nums">{row.quantity.toLocaleString("en-NG")}</span>
                </li>)}
              </ul>
            </section>}
            {bottleRows.length>0 && <section className="rounded-2xl border border-stone-200 p-4">
              <h3 className="pb-2 font-semibold">Empty bottles</h3>
              <ul className="divide-y divide-stone-100">
                {bottleRows.map(row=><li key={row.bottle_type} className="flex justify-between gap-3 py-2 text-sm">
                  <span>{visibleBottleName(row.bottle_type)}</span>
                  <span className="shrink-0 tabular-nums">{row.quantity.toLocaleString("en-NG")}</span>
                </li>)}
              </ul>
            </section>}
          </div> : <p className="text-sm text-stone-600">No empty stock recorded.</p>}
        </section>
      </section>
    );
  }

  const launchResult = await supabase.rpc("owner_starting_stock", { p_business_id: businessId });
  const launch = launchResult.error ? null : parseOwnerStartingStock(launchResult.data, businessId);
  if (launch?.state === "posted") {
    const [result, returnsResult] = await Promise.all([supabase.from("products")
      .select("id,business_id,name,bottles_per_crate,stock!stock_product_id_fkey(total_bottles)")
      .eq("business_id",businessId).order("name"),
      supabase.rpc("owner_empty_return_handoff", {p_business_id:businessId}),
    ]);
    const returnsHandoff = returnsResult.error ? null : parseOwnerEmptyReturnHandoff(returnsResult.data,businessId);
    const lines = result.data ?? [];
    if (result.error || lines.length !== launch.count || lines.some(line => line.business_id !== businessId ||
      typeof line.stock?.total_bottles !== "number")) throw new Error("Couldn’t verify the posted starting stock.");
    return <section className="mx-auto w-full max-w-2xl space-y-4 pb-8">
      <Link href={`/businesses/${businessId}`} className="depot-flow-control">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Depot Home
      </Link>
      <header>
        <p className="text-xs font-bold text-emerald-800">{business.business_name} · Inventory</p>
        <h1 className="mt-1 text-2xl font-extrabold">Starting stock</h1>
        {returnsHandoff && <p className="mt-1 flex items-center gap-2 text-sm text-[var(--review-muted)]">
          <CustomerIcon name="check" className="size-4 shrink-0" /> {launch.count} {launch.count === 1 ? "drink" : "drinks"} already posted
        </p>}
      </header>
      <div className="depot-identity-card grid gap-2 rounded-2xl border p-4">
        <DepotLaunchMeter progress={depotLaunchProgress([false, false, false, false], true, returnsHandoff?.state === "posted")} />
        <Link href={`/businesses/${businessId}/drinks`} className="depot-flow-control -ml-3 justify-self-start">
          Setup checklist <CustomerIcon name="chevron" className="size-4" />
        </Link>
      </div>
      {!returnsHandoff && <OwnerStartingStockCard businessId={businessId} launch={launch} editing={false} />}
      {returnsHandoff && <OwnerEmptyReturnCard key={returnsHandoff.state} businessId={businessId} state={returnsHandoff} />}
      <h2 className="text-base font-extrabold">Filled drinks</h2>
      <ul aria-label="Posted drink counts" className="divide-y divide-stone-200 rounded-2xl border border-stone-200 bg-white">
        {lines.map(line => <li key={line.id} className="p-4">
          <h2 className="font-bold">{line.name}</h2>
          <p className="text-sm text-[var(--review-muted)]">{line.stock?.total_bottles.toLocaleString("en-NG")} bottles</p>
        </li>)}
      </ul>
      <div className="rounded-2xl border border-[var(--rule)] p-4">
        <h2 className="font-bold">Open sales</h2>
        <p className="mt-1 text-sm text-[var(--review-muted)]">{returnsHandoff?.state === "posted"
          ? "Still locked until depot-only checkout and the saved return reserves can be handled safely."
          : "Locked while empty returns and checkout are being verified."}</p>
      </div>
    </section>;
  }

  const args = { p_business_id: businessId };
  const [selectionRead, countsRead] = await Promise.all([
    supabase.rpc("read_depot_opening_drink_selection", args),
    supabase.rpc("read_depot_bulk_drink_counts", args),
  ]);
  const selection = selectionRead.error ? null : parseSharedDrinkSelection(selectionRead.data);
  const counts = countsRead.error ? null : parseBulkDrinkCounts(countsRead.data);
  if (selection?.ids.length && counts) {
    const rows = countedDepotStock(selection, counts);
    const { data: names, error: namesError } = await supabase.from("product_catalogue")
      .select("id,name").in("id", selection.ids);
    const byName = new Map(names?.map(row => [row.id,row.name]));
    if (namesError || rows.some(row => !byName.has(row.id))) {
      throw new Error("Could not verify the drinks in this depot's opening inventory.");
    }
    rows.sort((a,b) => byName.get(a.id)!.localeCompare(byName.get(b.id)!));
    const recorded = rows.filter(row => row.loose !== null).length;
    return (
      <section className="mx-auto w-full max-w-2xl min-w-0 space-y-4 pb-8">
        <Link href={`/businesses/${businessId}/drinks`} className="depot-flow-control">
          <CustomerIcon name="chevron" className="size-4 rotate-180" /> Setup checklist
        </Link>
        <header className="space-y-2">
          <p className="text-xs font-bold text-emerald-800">{business.business_name} · Stock</p>
          <h1 className="text-2xl font-extrabold text-stone-950">Opening inventory</h1>
          <p className="text-sm leading-6 text-stone-600">
            {recorded} of {rows.length} drinks counted. These are your saved opening counts, not live stock.
          </p>
        </header>
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-950">
          Not posted to live stock or available for sale.
        </p>
        <ul aria-label="Saved drink counts" className="divide-y divide-stone-200 rounded-2xl border border-stone-200 bg-white">
          {rows.map(row => {
            const pack = row.kind === "carton_cans" ? "cartons" : row.kind === "pack_bottles" ? "packs" : "crates";
            const unit = row.kind === "carton_cans" ? "cans" : "bottles";
            const quantity = row.loose === null ? "Not counted" : row.full === null
              ? `${row.loose.toLocaleString("en-NG")} loose ${unit}`
              : `${row.full.toLocaleString("en-NG")} full ${pack} · ${row.loose.toLocaleString("en-NG")} loose ${unit}`;
            return <li key={row.id} className="min-w-0 space-y-1 p-4">
              <h2 className="break-words font-bold text-stone-950">{byName.get(row.id)}</h2>
              <p className="text-sm text-stone-700">{quantity}</p>
              {row.review ? <p className="text-xs font-semibold text-amber-900">Pack needs verification</p> :
                row.total !== null && <p className="text-xs text-stone-600">{row.total.toLocaleString("en-NG")} {unit} counted</p>}
            </li>;
          })}
        </ul>
      </section>
    );
  }

  const [owner, capability] = await Promise.all([
    loadOwnerAssortment(businessId),
    supabase.rpc("supports_exact_opening_drink_count", { p_business_id: businessId }),
  ]);
  const exactLooseCounts = !capability.error && capability.data === true;
  if (owner.state !== "ready") return (
    <section className="mx-auto max-w-2xl space-y-3">
      <Link href={`/businesses/${businessId}`} className="quiet-link">← Depot Home</Link>
      <h1 className="text-2xl font-bold">Opening stock is not enabled</h1>
      <p className="text-sm text-stone-600">
        This depot remains in setup. No stock was added or changed.
      </p>
    </section>
  );
  const { data, error } = await supabase.rpc(
    "preview_business_opening_count_progress", { p_business_id: businessId },
  );
  if (error || !data) return (
    <section className="mx-auto max-w-2xl space-y-3">
      <Link href={`/businesses/${businessId}/drinks`} className="quiet-link">
        ← Drinks and crates
      </Link>
      <h1 className="text-2xl font-bold">Opening stock is unavailable</h1>
      <p className="text-sm text-stone-600">
        Starting stock remains disabled until all the independent
        inventory permissions have been reviewed. Nothing was changed.
      </p>
    </section>
  );

  // Exact per-resource private opening markers are returned only by the
  // gated, owner-verified database function. Reject a malformed/truncated
  // response rather than showing already counted items as new.
  if (typeof data !== "object" || Array.isArray(data) ||
      data.businessId !== businessId || data.canActivate !== false ||
      data.readOnly !== true || data.truncated !== false ||
      !Array.isArray(data.lines) ||
      !data.lines.every((entry) => entry &&
        typeof entry === "object" && !Array.isArray(entry) &&
        ["drink", "crate", "bottle"].includes(String(entry.kind)) &&
        typeof entry.resource === "string")) {
    throw new Error("Could not verify initial physical stock progress.");
  }

  const progress = data.lines as Line[];
  return (
    <section className="depot-stock-setup mx-auto w-full max-w-2xl min-w-0 space-y-3 pb-8 pt-2 sm:pt-5">
      <nav aria-label="Setup navigation" className="flex flex-wrap items-center justify-between gap-x-2">
        <Link href={`/businesses/${businessId}/drinks`} className="depot-flow-control -ml-3">
          <CustomerIcon name="chevron" className="size-4 rotate-180" /> Setup checklist
        </Link>
        <Link href={`/businesses/${businessId}`} className="depot-flow-control -mr-3">
          <CustomerIcon name="home" className="size-4" /> Depot Home
        </Link>
      </nav>
      <header className="flex min-w-0 items-start gap-3 border-b border-[var(--rule)] pb-4">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-800">
          <CustomerIcon name="crate" className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="break-words text-xs font-bold text-emerald-800">{owner.name} · Setup</p>
          <h1 className="mt-1 break-words text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">
            Count your starting stock
          </h1>
          <p className="mt-1 text-sm leading-5 text-stone-600">
            Enter what’s physically at this depot today.
          </p>
        </div>
      </header>
      <SetupOpeningStockForm
        exactLooseCounts={exactLooseCounts}
        key={`${owner.ownerId}:${businessId}`}
        businessId={businessId}
        ownerId={owner.ownerId}
        requestId={randomUUID()}
        businessDate={businessDateInLagos()}
        setup={owner.snapshot}
        recorded={progress}
      />
    </section>
  );
}
