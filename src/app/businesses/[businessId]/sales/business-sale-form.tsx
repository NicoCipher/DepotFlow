"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { checkoutDeposit, depositCheckoutIssueText, type CheckoutDepositRates, type CheckoutDepositIssue } from "@/domain/checkout-deposit";
import { matchSaleEmpties } from "@/domain/sale-empties";
import { drinkMethods, splitDrinkInputs, type DrinkMethod } from "@/domain/tenant-split-payment";
import { SaleIcon } from "@/components/sale-icon";
import { CustomerIcon } from "@/components/customer-icon";
import { formatNaira } from "@/domain/products";
import { emptySaleDraft, matchesSaleCustomer, reviewedLine, type SaleCatalog, type SaleDraft } from "@/domain/sale-builder";
import { SaleEmptiesStep } from "@/components/sale-empties-step";
import { getCheckoutPreviousBalance, type saveBusinessSale } from "./actions";

type Line = { productId:string; crates:number; bottles:number };
const steps = [
  { id: "drinks", label: "Customer & drinks" },
  { id: "empties", label: "Empty returns" },
  { id: "payment", label: "Payment" },
] as const;

function emptyEmptiesState(): SaleDraft["emptiesV2"] {
  return {
    ...emptySaleDraft.emptiesV2,
    decisions: [],
    cratesTaken: {},
    returnedCrates: {},
    returnedBottles: {},
  };
}

export function BusinessSaleForm({businessId,businessDate,catalog,depositRates,onSubmit}:{
  businessId:string; businessDate:string; catalog:SaleCatalog; depositRates:CheckoutDepositRates|null;
  onSubmit: (input: Omit<Parameters<typeof saveBusinessSale>[0], "requestId" | "sessionOwnerId">) => Promise<string | null>;
}) {
  const products=catalog.products;
  const customers=catalog.customers;
  const [customerId,setCustomerId]=useState("");
  const [customerQuery,setCustomerQuery]=useState("");
  const [productId,setProductId]=useState(products[0]?.id??"");
  const [crates,setCrates]=useState("1");
  const [bottles,setBottles]=useState("0");
  const [lines,setLines]=useState<Line[]>([]);
  const [paid,setPaid]=useState("");
  const [confirmedDeposit,setConfirmedDeposit]=useState<string|null>(null);
  const router=useRouter();
  const [method,setMethod]=useState<DrinkMethod | "mixed">("cash");
  const [singleMethod,setSingleMethod]=useState<DrinkMethod>("cash");
  const [depositMethod,setDepositMethod]=useState<DrinkMethod | "">("");
  const [splitInputs,setSplitInputs]=useState({ cash:"",transfer:"",pos:"" });
  const [balance,setBalance]=useState<{customer:string;amount:number|null}>();
  const [checkingBalance,setCheckingBalance]=useState(false);
  const [oldPaid,setOldPaid]=useState("");
  const [oldMethod,setOldMethod]=useState<DrinkMethod | "">("");
  const [step,setStep]=useState<SaleDraft["step"]>("drinks");
  const [emptiesV2,setEmptiesV2]=useState<SaleDraft["emptiesV2"]>(emptyEmptiesState);
  const [message,setMessage]=useState("");
  const [busy,startTransition]=useTransition();
  const stepHeading=useRef<HTMLHeadingElement>(null);
  const lastStep=useRef(step);
  useEffect(()=>{
    if(lastStep.current===step) return;
    lastStep.current=step;
    stepHeading.current?.focus({preventScroll:true});
    stepHeading.current?.scrollIntoView({block:"start"});
  },[step]);

  const activeStep=steps.findIndex(item=>item.id===step);
  const customerSearch=customerQuery.trim().toLowerCase();
  // Keep the selected option mounted even if the operator searches again.
  // Name-only queries must not become a match against an empty phone number.
  const isPhoneQuery=/^\+?[\d\s().-]+$/.test(customerSearch)&&/\d/.test(customerSearch);
  const matchingCustomers=customers.filter(customer=>customer.name.toLowerCase().includes(customerSearch)||
    (isPhoneQuery&&matchesSaleCustomer(customer,customerSearch)));
  const visibleCustomers=customerSearch
    ? customers.filter(customer=>customer.id===customerId||matchingCustomers.includes(customer))
    : customers;

  const total=useMemo(()=>lines.reduce((sum,line)=>{
    const p=products.find(x=>x.id===line.productId);
    return !p?sum:sum+line.crates*(p.full_crate_price??0)+line.bottles*(p.bottle_price??0);
  },0),[lines,products]);
  const draftLines=useMemo(()=>lines.flatMap(line=>{
    const p=products.find(item=>item.id===line.productId);
    return p?[reviewedLine({
      productId:line.productId,
      quantity:{crates:line.crates,fraction:0,bottles:line.bottles},
    },p)]:[];
  }),[lines,products]);
  const emptiesDraft:SaleDraft={
    ...emptySaleDraft,
    customerId,
    lines:draftLines,
    step,
    businessDate,
    paid,
    paymentMethod:method,
    emptiesV2,
  };

  const requiresDeposit=Boolean(customers.find(c=>c.id===customerId)?.empties_deposit_required);
  const deposit=(()=>{
    if (step!=="payment" || !requiresDeposit) return {state:"none"} as const;
    try { return checkoutDeposit(true,matchSaleEmpties(emptiesDraft,catalog),depositRates); }
    catch { return {state:"blocked",reason:"review-empties"} as const; }
  })();
  const split=method==="mixed"?splitDrinkInputs(splitInputs,total):null;
  const paidValid=method==="mixed"?Boolean(split):/^\d+$/.test(paid)&&Number.isSafeInteger(Number(paid))&&Number(paid)<=total;
  const received=split?.paid??(paidValid?Number(paid):0);
  const depositAmount=deposit.state==="ready"?deposit.amount:0;
  const opening=balance?.customer===customerId ? balance?.amount : null;
  const payingOld=oldPaid.trim()!=="";
  const previous=payingOld&&typeof opening==="number"&&Number.isSafeInteger(opening)&&/^[1-9]\d*$/.test(oldPaid)&&
    Number.isSafeInteger(Number(oldPaid))&&Number(oldPaid)<=opening&&oldMethod
    ? {opening,amount:Number(oldPaid),method:oldMethod}:null;
  const previousReady=!payingOld||(!checkingBalance&&previous!==null);
  async function checkPrevious() {
    const checkedCustomer=customerId;
    setCheckingBalance(true);
    try { setBalance({customer:checkedCustomer,amount:await getCheckoutPreviousBalance(businessId,checkedCustomer)}); }
    catch { setBalance({customer:checkedCustomer,amount:null}); }
    finally { setCheckingBalance(false); }
  }

  const confirmationKey=deposit.state==="ready"&&depositMethod
    ? JSON.stringify([customerId,deposit.amount,deposit.revision,depositMethod,previous]) : null;
  const depositCollected=confirmationKey!==null && confirmedDeposit===confirmationKey;
  const describeIssue=(issue:CheckoutDepositIssue)=>depositCheckoutIssueText(issue,
    "crateTypeId" in issue ? catalog.crateTypes.find(c=>c.id===issue.crateTypeId)?.name : undefined);


  function resetEmpties() {
    setPaid("");
    setOldPaid("");
    setOldMethod("");
    setBalance(undefined);
    setSplitInputs({cash:"",transfer:"",pos:""});
    setDepositMethod("");
    setConfirmedDeposit(null);
    setEmptiesV2(emptyEmptiesState());
    setStep("drinks");
  }

  function addLine() {
    setMessage("");
    const p=products.find(x=>x.id===productId);
    const c=Number(crates), b=Number(bottles);
    if(!p||!/^\d+$/.test(crates)||!/^\d+$/.test(bottles)||
       !Number.isSafeInteger(c)||!Number.isSafeInteger(b)||c<0||b<0||c+b<1) {
      setMessage("Enter a valid whole-crate or bottle quantity."); return;
    }
    if((c>0&&p.full_crate_price===null)||(b>0&&p.bottle_price===null)) {
      setMessage("A selling price is missing. Fix this drink's price before selling."); return;
    }
    const qty=c*p.bottles_per_crate+b;
    if(!Number.isSafeInteger(qty)||p.available===null||qty>p.available) {
      setMessage("There is not enough verified stock for "+p.name+"."); return;
    }
    if(lines.some(x=>x.productId===p.id)) {
      setMessage("This drink is already in the sale. Remove it first to change its quantity."); return;
    }
    setLines(old=>[...old,{productId:p.id,crates:c,bottles:b}]);
    resetEmpties();
  }

  function submit() {
    setMessage("");
    if(!customerId){setMessage("Choose a customer.");return;}
    if(!lines.length){setMessage("Add at least one drink.");return;}
    if(step!=="payment"){setMessage("Review the returned empties before recording payment.");return;}
    if(!paidValid) {
      setMessage(method==="mixed"?"Enter at least two payment amounts that don’t exceed the drinks total.":"Enter an amount received between ₦0 and the sale total.");return;
    }
    if(!previousReady){setMessage("Check the amount and method for the previous balance.");return;}
    if (deposit.state==="blocked" || (deposit.state==="ready" && (!depositCollected || !depositMethod))) {
      setMessage("Confirm the refundable deposit was collected before recording the sale.");return;
    }
    const reviewedLines=lines.flatMap((line,index)=>{
      const expected=draftLines[index]?.reviewExpected;
      if(!expected||draftLines[index].productId!==line.productId) return [];
      const {full,half,quarter,bottle,size,crate,returnable,bottleType}=expected;
      return [{...line,reviewed:{full,half,quarter,bottle,size,crate,returnable,bottleType}}];
    });
    if(reviewedLines.length!==lines.length) {
      setMessage("Refresh and review the drinks before recording this sale.");return;
    }
    startTransition(async()=>{
      const outcome=await onSubmit({
        businessId,customerId,businessDate,paid:received,
        paymentMethod:method,lines:reviewedLines,emptiesV2,
        ...(split?{tenders:split.tenders}:{}),
        ...(previous?{previous}:{}),
        ...(deposit.state==="ready"&&depositMethod?{deposit:{amount:deposit.amount,revision:deposit.revision,method:depositMethod}}:{}),
      });
      if(outcome) setMessage(outcome);
    });
  }

  return <div className="space-y-5">
    {activeStep>=0&&<section aria-label="Checkout progress" className="space-y-2">
      <h2 ref={stepHeading} tabIndex={-1} className="scroll-mt-6 text-sm font-semibold">
        Step {activeStep+1} of {steps.length}: {steps[activeStep].label}
      </h2>
      <ol className="grid grid-cols-3 gap-1.5 text-xs">
        {steps.map((item,index)=><li key={item.id} aria-current={index===activeStep?"step":undefined}
          className={`border-t-2 pt-1.5 ${index===activeStep?"border-emerald-700 font-semibold text-emerald-900":index<activeStep?"border-emerald-300 text-stone-700":"border-stone-200 text-stone-600"}`}>
          {item.label}
        </li>)}
      </ol>
    </section>}
    <section className="space-y-2">
      {step==="drinks"&&customers.length>1&&<div className="space-y-1">
        <label className="block text-sm font-semibold" htmlFor="business-sale-customer-search">Find a customer</label>
        <input id="business-sale-customer-search" className="min-h-11 w-full" type="search" value={customerQuery}
          placeholder="Name or phone number" onChange={e=>setCustomerQuery(e.target.value)}/>
        {customerSearch&&!matchingCustomers.length&&<p className="text-sm text-stone-700" role="status">
          No matches. {customerId?"Your selected customer is unchanged.":"Try a different name or number."}
        </p>}
      </div>}
      <label className="block text-sm font-semibold" htmlFor="business-sale-customer">Customer</label>
      <select id="business-sale-customer" className="min-h-11 w-full" value={customerId}
        onChange={e=>{setCustomerId(e.target.value);setCustomerQuery("");resetEmpties();}}>
        <option value="">Choose customer</option>
        {visibleCustomers.map(c=><option key={c.id} value={c.id}>{c.name}{c.empties_deposit_required?" · deposit required":""}</option>)}
      </select>
    </section>

    {step==="drinks"&&<section className="space-y-3 rounded-2xl border border-stone-200 p-4">
      <h2 className="font-bold">Add drinks</h2>
      <label className="block text-sm font-semibold" htmlFor="business-sale-product">Drink</label>
      <select id="business-sale-product" className="w-full" value={productId} onChange={e=>setProductId(e.target.value)}>
        {products.map(p=><option key={p.id} value={p.id}>{p.name}{p.size?" · "+p.size:""}</option>)}
      </select>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm">Full crates<input className="mt-1 w-full" type="number" inputMode="numeric" min="0" step="1" value={crates} onChange={e=>setCrates(e.target.value)}/></label>
        <label className="text-sm">Loose bottles<input className="mt-1 w-full" type="number" inputMode="numeric" min="0" step="1" value={bottles} onChange={e=>setBottles(e.target.value)}/></label>
      </div>
      <p className="text-xs text-stone-600">Full crates and loose bottles only. Partial crates are not included in this first checkout.</p>
      <button type="button" className="secondary min-h-11 w-full" onClick={addLine}>Add drink to sale</button>
    </section>}

    {step!=="payment"&&lines.length>0&&<section className="rounded-2xl bg-stone-100 p-4">
      <h2 className="font-bold">Sale summary</h2>
      <ul className="mt-2 divide-y divide-stone-200">
        {lines.map(line=>{
          const p=products.find(x=>x.id===line.productId)!;
          const amount=line.crates*(p.full_crate_price??0)+line.bottles*(p.bottle_price??0);
          return <li key={line.productId} className="flex items-start justify-between gap-3 py-2 text-sm">
            <span className="min-w-0">{p.name} · {line.crates} crates + {line.bottles} bottles</span>
            <strong className="shrink-0 tabular-nums">{formatNaira(amount)}</strong>
            {step==="drinks"&&<button type="button" className="depot-flow-control" onClick={()=>{setLines(old=>old.filter(x=>x.productId!==line.productId));resetEmpties();}}>Remove</button>}
          </li>;
        })}
      </ul>
      <div className="mt-3 flex justify-between border-t border-stone-300 pt-3 font-bold"><span>Total</span><span className="tabular-nums">{formatNaira(total)}</span></div>
      {step==="drinks"&&<button type="button" className="primary mt-4 min-h-12 w-full" disabled={!customerId||!lines.length}
        onClick={()=>{setMessage("");setEmptiesV2(emptyEmptiesState());setStep("empties");}}>
        Review returned empties
      </button>}
    </section>}

    {step==="empties"&&<SaleEmptiesStep
      businessId={businessId}
      draft={emptiesDraft}
      catalog={catalog}
      allowDepositCheckout={result=>checkoutDeposit(requiresDeposit,result,depositRates).state==="ready"}
      describeDepositIssue={result=>{
        const issue=checkoutDeposit(requiresDeposit,result,depositRates);
        return issue.state==="blocked"&&issue.reason!=="review-empties" ? {
          message:describeIssue(issue),canOpenPrices:issue.reason!=="invalid",
        } : null;
      }}
      refreshDepositPrices={()=>{setConfirmedDeposit(null);router.refresh();}}
      update={patch=>{
        if(patch.emptiesV2) setEmptiesV2(patch.emptiesV2);
        if(patch.step) setStep(patch.step);
      }}
      onBack={()=>setStep("drinks")}
    />}

    {step==="payment"&&<section className="grid gap-4 rounded-[1.5rem] border border-[var(--rule)] bg-[var(--surface)] p-4 shadow-sm sm:p-6">
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="depot-identity-icon grid size-9 shrink-0 place-items-center rounded-xl"><CustomerIcon name="money" className="size-5"/></span>
          <h2 className="text-lg font-extrabold tracking-tight">Payment</h2>
        </div>
        <button type="button" className="depot-flow-control" onClick={()=>{setConfirmedDeposit(null);setStep("empties");}}>
          <CustomerIcon name="chevron" className="size-4 rotate-180"/> Empties
        </button>
      </header>
      <div className="overflow-hidden rounded-2xl border border-[var(--rule)]">
        <div className="grid gap-0.5 bg-[#093e30] px-4 py-3.5">
          <p className="text-xs font-bold text-[#cae9da]">Collect now</p>
          <p className="break-words text-[clamp(1.8rem,8vw,2.35rem)] font-extrabold leading-tight tracking-tight text-white tabular-nums">
            {paidValid&&previousReady&&deposit.state!=="blocked"?formatNaira(received+depositAmount+(previous?.amount??0)):"—"}
          </p>
        </div>
        <dl className="grid divide-y divide-[var(--rule)] bg-[var(--surface-soft)] px-4 py-1 text-sm [&>div]:py-1.5 [&_dd]:shrink-0">
          <div className="flex justify-between gap-2"><dt>Drinks paid now</dt><dd className="font-semibold tabular-nums">{paidValid?formatNaira(received):"—"}</dd></div>
          {previous&&<div className="flex justify-between gap-2"><dt>Previous balance payment</dt><dd className="font-semibold tabular-nums">{formatNaira(previous.amount)}</dd></div>}
          {deposit.state==="ready"&&<div className="flex justify-between gap-2"><dt>Refundable deposit</dt><dd className="font-semibold tabular-nums">{formatNaira(depositAmount)}</dd></div>}
        </dl>
      </div>

      <div className="grid gap-2 rounded-xl border border-[var(--rule)] px-3 py-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold">Drinks payment</h3>
          <p className="text-xs text-[var(--review-muted)]">Drinks total <strong className="tabular-nums">{formatNaira(total)}</strong></p>
        </div>
        <div role="group" aria-label="Payment method for drinks" className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--surface-soft)] p-1">
          {(["single","mixed"] as const).map(mode=>{
            const active=(method==="mixed") === (mode==="mixed");
            return <button key={mode} type="button" aria-pressed={active} onClick={()=>{
              setMethod(mode==="mixed"?"mixed":singleMethod);setConfirmedDeposit(null);
            }} className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-1.5 text-xs font-bold ${active?"bg-[var(--surface)] text-[var(--identity-accent)] shadow-sm ring-1 ring-[var(--rule)]":"text-[var(--review-muted)]"}`}>
              <SaleIcon name={mode==="mixed"?"split":"cash"} className="size-4 shrink-0"/>{mode==="mixed"?"Split payment":"One method"}
            </button>;
          })}
        </div>
        {method!=="mixed"?<div className="grid grid-cols-2 gap-2">
          <label className="m-0 grid gap-1 text-xs font-bold">Method
            <select value={method} onChange={e=>{const selected=e.target.value as DrinkMethod;setMethod(selected);setSingleMethod(selected);setConfirmedDeposit(null);}}>
              <option value="cash">Cash</option><option value="transfer">Bank transfer</option><option value="pos">POS</option>
            </select>
          </label>
          <label className="m-0 grid gap-1 text-xs font-bold">Paying now for drinks (₦)
            <input type="number" inputMode="numeric" min="0" step="1" value={paid} onChange={e=>{setPaid(e.target.value);setConfirmedDeposit(null);}}/>
          </label>
        </div>:<fieldset className="min-w-0">
          <legend className="sr-only">Split the drinks payment</legend>
          <p className="mb-1 text-xs leading-5 text-[var(--review-muted)]">Enter drinks payment only. Use at least two methods.</p>
          <div className="divide-y divide-[var(--rule)]">
            {drinkMethods.map(option=><label key={option} className="m-0">
              <span className="grid min-h-[3.1rem] grid-cols-[minmax(0,1fr)_minmax(7rem,0.75fr)] items-center gap-2 py-1">
                <span className="flex min-w-0 items-center gap-2 text-sm font-semibold">
                  <SaleIcon name={option} className="size-4 shrink-0 text-[var(--identity-accent)]"/>
                  <span>{option==="cash"?"Cash":option==="pos"?"POS":"Bank transfer"}</span>
                </span>
                <span className="flex min-w-0 items-center rounded-lg border border-[var(--field-border)] bg-[var(--surface)] pl-2.5 focus-within:ring-2 focus-within:ring-[#307456]/45">
                  <span aria-hidden="true" className="text-xs text-[var(--review-muted)]">₦</span>
                  <input aria-label={`${option==="cash"?"Cash":option==="pos"?"POS":"Bank transfer"} (₦)`} className="min-h-10! min-w-0 flex-1 border-0! bg-transparent! px-2! py-1! text-right font-semibold tabular-nums outline-none!" inputMode="numeric" pattern="[1-9][0-9]{0,9}" placeholder="—" value={splitInputs[option]} onChange={e=>{
                    setSplitInputs(previous=>({...previous,[option]:e.target.value}));setConfirmedDeposit(null);
                  }}/>
                </span>
              </span>
            </label>)}
          </div>
        </fieldset>}
        {paidValid&&total>received&&<p className="flex flex-wrap items-baseline justify-between gap-x-2 rounded-lg bg-[var(--surface-soft)] px-2.5 py-2 text-xs">
          <span>Still owed for these drinks</span><strong className="tabular-nums">{formatNaira(total-received)}</strong>
        </p>}
      </div>
      <details className="group rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-3">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-2"><CustomerIcon name="history" className="size-4 shrink-0 text-[var(--identity-accent)]"/> Pay a previous balance</span>
          <span className="flex items-center gap-1.5 text-xs text-[var(--review-muted)]">{previous?formatNaira(previous.amount):"Optional"}<CustomerIcon name="chevron" className="size-4 group-open:rotate-90"/></span>
        </summary>
        <div className="space-y-2 border-t border-[var(--rule)] py-3">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            {typeof opening==="number"&&<p className="text-sm">Previous balance (B/D) <strong className="block tabular-nums">{formatNaira(opening)}</strong></p>}
            <button type="button" disabled={checkingBalance} onClick={checkPrevious} className="depot-flow-control min-h-11">
              {checkingBalance?"Checking…":typeof opening==="number"?"Refresh balance":"Check previous balance"}
            </button>
          </div>
          {balance?.customer===customerId&&opening===null&&<p role="status" className="text-xs text-[var(--review-muted)]">Can’t confirm the previous balance. Try again or leave it blank to skip.</p>}
          {typeof opening==="number"&&opening>0&&<>
            <div className="grid grid-cols-2 gap-2">
              <label className="m-0 space-y-1 text-xs font-bold"><span aria-hidden="true">Amount (₦)</span>
                <input aria-label="Pay toward old balance (₦)" inputMode="numeric" value={oldPaid} onChange={e=>{setOldPaid(e.target.value);setConfirmedDeposit(null);}}/>
              </label>
              <label className="m-0 space-y-1 text-xs font-bold"><span aria-hidden="true">Method</span>
                <select aria-label="Old balance payment method" value={oldMethod} onChange={e=>{setOldMethod(e.target.value as typeof oldMethod);setConfirmedDeposit(null);}}>
                  <option value="">Choose a method</option><option value="cash">Cash</option><option value="transfer">Bank transfer</option><option value="pos">POS</option>
                </select>
              </label>
            </div>
            {previous&&paidValid&&<p className="flex flex-wrap justify-between gap-x-2 rounded-lg bg-[var(--surface-soft)] px-2.5 py-2 text-xs"><span>Balance after sale (C/D)</span> <strong className="tabular-nums">{formatNaira(previous.opening-previous.amount+total-received)}</strong></p>}
          </>}
          {payingOld&&!previousReady&&<p role="alert" className="text-xs font-semibold text-amber-900">Enter an amount within the previous balance and choose a payment method, or clear the amount.</p>}
          {payingOld&&!(typeof opening==="number"&&opening>0)&&<button type="button" onClick={()=>{setOldPaid("");setOldMethod("");setConfirmedDeposit(null);}} className="secondary min-h-11 px-3 text-sm">Clear previous-balance payment</button>}
        </div>
      </details>
      {deposit.state==="ready"&&<div className="grid gap-2 rounded-xl border border-[var(--rule)] bg-[var(--surface-soft)] px-3 py-3">
        <label className="m-0">
          <span className="mb-1.5 flex items-center justify-between gap-2 text-sm font-extrabold"><span className="flex items-center gap-2"><CustomerIcon name="return" className="size-4 text-[var(--identity-accent)]"/> Refundable deposit</span><span className="shrink-0 tabular-nums">{formatNaira(depositAmount)}</span></span>
          <select aria-label="How was the deposit paid?" className="min-h-11! py-2! text-sm!" value={depositMethod} onChange={event=>{setDepositMethod(event.target.value as typeof depositMethod);setConfirmedDeposit(null);}}>
            <option value="">Choose a method</option><option value="cash">Cash</option><option value="transfer">Bank transfer</option><option value="pos">POS</option>
          </select>
        </label>
        <label className="m-0">
          <span className="flex min-h-9 items-center gap-2.5 text-sm font-semibold">
            <input type="checkbox" disabled={!depositMethod} checked={depositCollected} onChange={event=>setConfirmedDeposit(event.target.checked?confirmationKey:null)} />
            <span>I collected the {formatNaira(depositAmount)} deposit</span>
          </span>
        </label>
      </div>}
      {deposit.state==="blocked"&&<p role="alert" className="text-sm font-semibold">{describeIssue(deposit)} Don’t collect payment yet.</p>}
      <button type="button" disabled={busy||!lines.length||!paidValid||!previousReady||deposit.state==="blocked"||(deposit.state==="ready"&&(!depositCollected||!depositMethod))}
        className="primary min-h-12 w-full" onClick={submit}>{busy?"Recording sale…":"Record sale"}</button>
    </section>}

    {message&&<p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{message}</p>}

  </div>;
}
