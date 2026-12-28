import { customerEmptiesRpc } from "@/lib/depot/customer-empties-access";
import { readDirectoryObligations } from "@/domain/customer-overview";
import { CustomerDirectory } from "@/components/customer-directory";
import { CustomerDirectorySearch } from "@/components/customer-directory-search";
import { getDepotPageSession, readDepotPageMemberships, depotPageSalesAvailable, readDepotPageReturnAccess } from "@/lib/businesses/depot-page-session";
import { CustomerDirectoryCard } from "@/components/customer-account-ui";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { SetupNewCustomerForm } from "@/components/setup-new-customer-form";
import { isUuid } from "@/domain/ids";
import { customerSearchFilter } from "@/domain/customers";
import { loadOwnerAssortment } from "@/lib/businesses/setup";

export default async function BusinessCustomersPage({
  params, searchParams,
}: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ opened?: string; added?: string; customer?: string; q?: string; page?: string; task?: string }>;
}) {
  const { businessId } = await params;
  if (!isUuid(businessId)) notFound();

  const { supabase, user, authError } = await getDepotPageSession();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");
  const { data: businesses, error: listError } =
    await readDepotPageMemberships(supabase);
  const business = businesses?.find((item) =>
    item.business_id === businessId &&
    item.member_kind === "owner" &&
    ["setup", "active"].includes(item.business_status)
  );
  if (listError || !business) notFound();

  const isSetup = business.business_status === "setup";
  if (isSetup) {
    const owner = await loadOwnerAssortment(businessId);
    if (owner.state !== "ready") {
      return (
        <section className="mx-auto max-w-2xl space-y-3">
          <Link href={`/businesses/${businessId}`} className="depot-flow-control"><CustomerIcon name="chevron" className="size-4 rotate-180"/> Depot Home</Link>
          <h1 className="text-2xl font-bold">Customer setup is not available</h1>
          <p className="text-sm text-stone-600">
            Customer registration is locked until the verified setup release. No customers or balances were changed.
          </p>
        </section>
      );
    }
  }

  const query = await searchParams;
  const task = !isSetup && (query.task === "returns" || query.task === "receive-empties" || query.task === "record-payment") ? query.task : null;
  const search = (query.q ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  const rawPage = Number(query.page ?? "1");
  const page = Number.isSafeInteger(rawPage) && rawPage > 0
    ? Math.min(rawPage, 10000) : 1;
  const pageSize = 50;
  const offset = (page - 1) * pageSize;
  const customerListUrl = (nextPage: number) => {
    const params = new URLSearchParams();
    if (search) params.set("q", search);
    if (task) params.set("task", task);
    if (nextPage > 1) params.set("page", String(nextPage));
    const suffix = params.toString();
    return `/businesses/${businessId}/customers${suffix ? `?${suffix}` : ""}`;
  };

  let request = supabase.from("customers")
    .select("id,name,phone,business_id", { count: "exact" })
    .eq("business_id", businessId)
    .is("archived_at", null);
  if (search) request = request.or(customerSearchFilter(search));
  // Reuse one permission result for the payment picker and the money read.
  // Supabase builders are lazy thenables, so resolve this one exactly once.
  const paymentRead = Promise.resolve(!isSetup && (!task || task === "record-payment")
    ? supabase.rpc("can_record_business_customer_payment", { p_business_id: businessId }) : null);
  const taskRead = task === "record-payment" ? paymentRead
    : task === "receive-empties" ? customerEmptiesRpc(supabase)("can_record_customer_empty_intake", { p_business_id: businessId })
    : task === "returns" ? readDepotPageReturnAccess(supabase, businessId) : null;
  const addedId = query.added === "1" && typeof query.customer === "string" && isUuid(query.customer)
    ? query.customer : null;
  const openedId = query.opened === "1" && typeof query.customer === "string" && isUuid(query.customer)
    ? query.customer : null;

  // Only verified customers can trigger balance reads. The sales shortcut and
  // add-customer schema check are independent and can finish alongside them.
  const directoryRead = Promise.all([
    request.order("name", { ascending: true })
      .order("id", { ascending: true }).range(offset, offset + pageSize - 1),
    taskRead,
  ]).then(async ([result, access]) => {
    if (result.error || !result.data || result.count === null ||
        result.data.some((customer) => customer.business_id !== businessId)) {
      throw new Error("Could not verify the selected depot's customers.");
    }
    const created = addedId
      ? await supabase.from("customers").select("id,name,business_id")
          .eq("business_id", businessId).eq("id", addedId)
          .is("archived_at", null).maybeSingle()
      : null;
    if (created?.error || (created?.data && created.data.business_id !== businessId)) {
      throw new Error("Could not verify the recently saved customer.");
    }

    const activeTask = access?.data === true && !access.error ? task : null;
    const ids = result.data.map(customer => customer.id);
    const showCardBalances = !isSetup && !activeTask && ids.length > 0;
    const showMoney = (showCardBalances || activeTask === "record-payment") && ids.length > 0;
    const [openingConfirmation, balances, amounts, crateRows, bottleRows] = await Promise.all([
      openedId ? supabase.from("customer_opening_balances").select("customer_id")
        .eq("business_id", businessId).eq("customer_id", openedId).maybeSingle() : null,
      isSetup && ids.length > 0 ? supabase.from("customer_opening_balances")
        .select("customer_id").eq("business_id", businessId).in("customer_id", ids) : null,
      paymentRead.then(paymentAccess => showMoney && paymentAccess?.data === true && !paymentAccess.error
        ? supabase.from("money_owed").select("amount,business_id,customer_id")
          .eq("business_id", businessId).in("customer_id", ids) : null),
      showCardBalances ? supabase.from("crate_obligations")
        .select("business_id,customer_id,quantity", { count: "exact" })
        .filter("business_id", "eq", businessId).in("customer_id", ids).gt("quantity", 0).limit(500) : null,
      showCardBalances ? supabase.from("bottle_obligations")
        .select("business_id,customer_id,quantity", { count: "exact" })
        .filter("business_id", "eq", businessId).in("customer_id", ids).gt("quantity", 0).limit(500) : null,
    ]);
    return {
      result: { data: result.data, count: result.count }, activeTask, ids, showCardBalances,
      created, openingConfirmation, balances, amounts, crateRows, bottleRows,
    };
  });
  const [directory, canSell, customerLinkSchema] = await Promise.all([
    directoryRead,
    !isSetup && depotPageSalesAvailable(supabase, businessId),
    supabase.from("walk_in_sale_customers").select("sale_id", { head: true }).eq("business_id", businessId).limit(1),
    // Observe early payment failures even if customer validation rejects.
    paymentRead,
  ]);
  const { result, activeTask, ids, showCardBalances, created, openingConfirmation,
    balances, amounts, crateRows, bottleRows } = directory;
  const total = result.count;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const base=`/businesses/${businessId}`;
  const list=base+"/customers";
  const clearSearch = task ? `${list}?task=${task}` : list;
  const newCustomerRequestId=randomUUID();
  const recorded=balances&&!balances.error ? new Set(balances.data?.map(b=>b.customer_id)??[]) : null;
  const notices = <>
      {task && !activeTask && <p role="status" className="rounded-xl bg-stone-100 p-3 text-sm text-stone-700">This action isn’t available right now. You can still view customer accounts.</p>}
      {openingConfirmation?.data?.customer_id===openedId && !!openedId && <p role="status" className="flex items-center gap-2 rounded-xl border border-[var(--rule)] bg-[var(--surface-soft)] p-3 text-sm font-semibold"><CustomerIcon name="check" className="size-5"/> Opening balances saved.</p>}
      {addedId && !created?.data && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">Couldn’t find that saved customer in this depot. Check the list before trying again.</p>}
      {query.added === "1" && created?.data && (
        <div id="customer-saved" className="scroll-mt-5 space-y-2 rounded-xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4 text-sm" role="status">
          <p className="flex items-center gap-2 font-semibold"><CustomerIcon name="check" className="size-5"/> Customer saved in this depot.</p>
          <p className="break-words font-bold">{created.data.name}</p>
          {!isSetup && <Link className="secondary inline-flex min-h-11 items-center gap-2" href={`${list}/${created.data.id}/pay`}>
            View customer account <CustomerIcon name="arrow" className="size-4"/>
          </Link>}
          {isSetup && <Link className="primary flex min-h-12 items-center justify-center gap-2" href={`${list}/${created.data.id}/opening`}>
            Record old balances for {created.data.name} <CustomerIcon name="arrow" className="size-4"/>
          </Link>}
        </div>
      )}
  </>;
  if(!isSetup){
    const crateBalances = crateRows ? readDirectoryObligations(businessId, ids, crateRows) : null;
    const bottleBalances = bottleRows ? readDirectoryObligations(businessId, ids, bottleRows) : null;
    const verified=amounts && !amounts.error && amounts.data.every(row=>row.business_id===businessId && ids.includes(row.customer_id));
    const moneyByCustomer = new Map(verified ? amounts.data?.map(row=>[row.customer_id,row.amount]) : []);
    return <div className="space-y-5 pb-8">
      <CustomerDirectory path={list} query={search} total={total} page={page}
        hasNext={page<totalPages} previousHref={customerListUrl(page-1)} nextHref={customerListUrl(page+1)}
        addHref="#add-customer" task={task} notices={notices}
        description={activeTask==="record-payment"?"Choose the customer who paid. The payment form opens after you select them.":activeTask==="returns"?"Choose a customer to see returns from deposit sales.":activeTask==="receive-empties"?"Choose who brought the empties back. They don’t need an existing balance.":undefined}>
        {result.data.length ? result.data.map(customer => <CustomerDirectoryCard key={customer.id} name={customer.name}
          phone={customer.phone} href={`${list}/${customer.id}/${activeTask==="receive-empties" ? "returns/receive" : activeTask==="returns" ? "returns" : activeTask==="record-payment" ? "pay?open=payment#record-customer-payment" : "pay"}`}
          balances={showCardBalances ? {
            money: verified ? moneyByCustomer.get(customer.id) ?? null : undefined,
            crates: crateBalances?.get(customer.id) ?? null,
            bottles: bottleBalances?.get(customer.id) ?? null,
          } : activeTask==="record-payment" && verified ? {money:moneyByCustomer.get(customer.id)??null} : undefined}
          actionLabel={activeTask==="record-payment"?((moneyByCustomer.get(customer.id)??0)>0?"Record payment":"Check balance"):activeTask==="receive-empties"?"Record return":activeTask==="returns"?"View returns":undefined}/>) : null}
      </CustomerDirectory>
      {!task && <Link href={`${list}/archived`} className="depot-flow-control min-h-11 gap-2 text-sm">
        <CustomerIcon name="history" className="size-4"/> Archived customers
      </Link>}
      <SetupNewCustomerForm key={newCustomerRequestId} businessId={businessId} requestId={newCustomerRequestId} phoneOptional={!customerLinkSchema.error} knownCustomers={result.data}/>
      {canSell && <Link href={base+"/sales"} className="primary inline-flex min-h-12 items-center justify-center gap-2">
        Record a sale <CustomerIcon name="arrow" className="size-4"/>
      </Link>}
    </div>;
  }
  return (
    <section className="mx-auto w-full max-w-3xl space-y-5 pb-8">
      <Link href={base+"/drinks"} className="depot-flow-control -ml-3">
        <CustomerIcon name="chevron" className="size-4 rotate-180"/>Setup checklist
      </Link>
      <header className="depot-identity-card flex items-start gap-3 rounded-2xl border p-4 sm:p-5">
        <span aria-hidden="true" className="depot-identity-icon grid size-11 shrink-0 place-items-center rounded-xl"><CustomerIcon name="person" className="size-5"/></span>
        <div className="min-w-0 flex-1">
          <p className="depot-identity-eyebrow text-xs font-extrabold uppercase tracking-wide">{business.business_name} · Setup</p>
          <h1 className="mt-1 break-words text-2xl font-extrabold tracking-tight">Customers</h1>
          <p className="mt-1 text-sm text-[var(--review-muted)]">Add customers, then record what was outstanding before DepotFlow. You can do one customer at a time.</p>
        </div>
      </header>
      {notices}
      <section aria-label="Customer list" className="space-y-3 rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-extrabold">{search?"Search results":"Customer list"} <span className="ml-1 text-xs tabular-nums text-[var(--review-muted)]">{total}</span></h2>
          {isSetup&&total>0&&<a href="#add-customer" className="depot-flow-control text-sm">+ Add customer</a>}
        </div>
        <CustomerDirectorySearch path={list} query={search} clearPath={clearSearch} task={task}/>
        {result.data.length>0 ? <ul className="space-y-2">
            {result.data.map(customer=>{
              const saved=recorded?.has(customer.id);
              return <li key={customer.id} className="grid gap-2 rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-3 sm:grid-cols-[1fr_auto] sm:items-center">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span aria-hidden="true" className="depot-identity-icon grid size-9 shrink-0 place-items-center rounded-lg"><CustomerIcon name="person" className="size-4"/></span>
                  <div className="min-w-0">
                    <strong className="block break-words text-sm">{customer.name}</strong>
                    <p className="text-xs tabular-nums text-[var(--review-muted)]">{customer.phone}</p>
                    {isSetup&&recorded&&<p className="mt-1 flex items-center gap-1 text-xs font-semibold">
                      <CustomerIcon name={saved?"check":"history"} className="size-3.5"/> {saved?"Opening saved":"Not recorded"}
                    </p>}
                  </div>
                </div>
                {<Link href={`${list}/${customer.id}/opening`} className="secondary min-h-11 justify-center gap-2 text-sm"
                  aria-label={`${saved?"Review opening for":"Old balances for"} ${customer.name}`}>
                  {saved?"Review opening":"Old balances"} <CustomerIcon name="chevron" className="size-4"/>
                </Link>}
              </li>;
            })}
          </ul>:<p className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-3 text-sm text-[var(--review-muted)]">
            {search?"No customers match that search.":page>1?"No customers on this page.":"No customers yet. Add your first customer below."}
          </p>}
        {(totalPages>1||page>1)&&<nav className="flex items-center justify-between gap-2 border-t border-[var(--rule)] pt-3" aria-label="Customer pages">
          {page>1?<Link className="secondary min-h-11" href={customerListUrl(page-1)}>Previous</Link>:<span/>}
          <span className="text-xs tabular-nums text-[var(--review-muted)]">Page {page} of {totalPages}</span>
          {page<totalPages&&<Link className="secondary min-h-11" href={customerListUrl(page+1)}>Next</Link>}
        </nav>}
      </section>
      <SetupNewCustomerForm key={newCustomerRequestId} businessId={businessId} requestId={newCustomerRequestId} phoneOptional={!customerLinkSchema.error} knownCustomers={result.data}/>
      <Link href={base+"/opening"} className="depot-flow-control gap-2">
        <CustomerIcon name="clipboard" className="size-4"/> Review opening balances <CustomerIcon name="chevron" className="size-4"/>
      </Link>
    </section>
  );
}
