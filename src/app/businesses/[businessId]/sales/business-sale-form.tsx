"use client";
import { useMemo, useState, useTransition } from "react";
import { checkoutDeposit, type CheckoutDepositRates } from "@/domain/checkout-deposit";
import { matchSaleEmpties } from "@/domain/sale-empties";
import { drinkMethods, splitDrinkInputs, type DrinkMethod } from "@/domain/tenant-split-payment";
import { CustomerIcon } from "@/components/customer-icon";
import { formatNaira } from "@/domain/products";
import { emptySaleDraft, reviewedLine, type SaleCatalog, type SaleDraft } from "@/domain/sale-builder";
import { SaleEmptiesStep } from "@/components/sale-empties-step";
import type { saveBusinessSale } from "./actions";

type Line = { productId:string; crates:number; bottles:number };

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
  const [productId,setProductId]=useState(products[0]?.id??"");
  const [crates,setCrates]=useState("1");
  const [bottles,setBottles]=useState("0");
  const [lines,setLines]=useState<Line[]>([]);
  const [paid,setPaid]=useState("");
  const [depositCollected,setDepositCollected]=useState(false);
  const [method,setMethod]=useState<DrinkMethod | "mixed">("cash");
  const [depositMethod,setDepositMethod]=useState<DrinkMethod | "">("");
  const [splitInputs,setSplitInputs]=useState({ cash:"",transfer:"",pos:"" });
  const [step,setStep]=useState<SaleDraft["step"]>("drinks");
  const [emptiesV2,setEmptiesV2]=useState<SaleDraft["emptiesV2"]>(emptyEmptiesState);
  const [message,setMessage]=useState("");
  const [busy,startTransition]=useTransition();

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
    catch { return {state:"blocked"} as const; }
  })();
  const split=method==="mixed"?splitDrinkInputs(splitInputs,total):null;
  const paidValid=method==="mixed"?Boolean(split):/^\d+$/.test(paid)&&Number.isSafeInteger(Number(paid))&&Number(paid)<=total;
  const received=split?.paid??(paidValid?Number(paid):0);
  const depositAmount=deposit.state==="ready"?deposit.amount:0;

  function resetEmpties() {
    setPaid("");
    setSplitInputs({cash:"",transfer:"",pos:""});
    setDepositMethod("");
    setDepositCollected(false);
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
        ...(deposit.state==="ready"&&depositMethod?{deposit:{amount:deposit.amount,revision:deposit.revision,method:depositMethod}}:{}),
      });
      if(outcome) setMessage(outcome);
    });
  }

  return <div className="space-y-5">
    <section className="space-y-2">
      <label className="block text-sm font-semibold" htmlFor="business-sale-customer">Customer</label>
      <select id="business-sale-customer" className="w-full" value={customerId}
        onChange={e=>{setCustomerId(e.target.value);resetEmpties();}}>
        <option value="">Choose customer</option>
        {customers.map(c=><option key={c.id} value={c.id}>{c.name}{c.empties_deposit_required?" · deposit required":""}</option>)}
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
        <button type="button" className="depot-flow-control" onClick={()=>{setDepositCollected(false);setStep("empties");}}>
          <CustomerIcon name="chevron" className="size-4 rotate-180"/> Empties
        </button>
      </header>
      <div className="grid gap-3 rounded-2xl bg-[var(--surface-soft)] p-4">
        <dl className="grid gap-2 text-sm">
          <div className="flex justify-between gap-2"><dt>Drinks</dt><dd className="font-bold tabular-nums">{formatNaira(total)}</dd></div>
          {deposit.state==="ready"&&<div className="flex justify-between gap-2"><dt>Refundable deposit</dt><dd className="font-bold tabular-nums">{formatNaira(depositAmount)}</dd></div>}
          {paidValid&&total>received&&<div className="flex justify-between gap-2"><dt>Drinks still owed</dt><dd className="font-bold tabular-nums">{formatNaira(total-received)}</dd></div>}
        </dl>
        <div className="flex items-baseline justify-between gap-2 border-t border-[var(--rule)] pt-3">
          <p className="text-sm font-bold">Total to collect now</p>
          <p className="break-words text-xl font-extrabold tracking-tight tabular-nums">
            {paidValid&&deposit.state!=="blocked"?formatNaira(received+depositAmount):"—"}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="m-0 grid gap-1 text-sm font-bold">Payment method for drinks
          <select className="w-full" value={method} onChange={e=>{setMethod(e.target.value as typeof method);setDepositCollected(false);}}>
            <option value="cash">Cash</option><option value="transfer">Bank transfer</option><option value="pos">POS</option><option value="mixed">Split payment</option>
          </select>
        </label>
        {method!=="mixed"&&<label className="m-0 grid gap-1 text-sm font-bold">Paying now for drinks (₦)
          <input className="w-full" type="number" inputMode="numeric" min="0" step="1" value={paid} onChange={e=>{setPaid(e.target.value);setDepositCollected(false);}}/>
        </label>}
      </div>
      {method==="mixed"&&<fieldset className="grid gap-3 rounded-xl border border-[var(--rule)] p-3 sm:grid-cols-3">
        <legend className="px-1 text-sm font-bold">Split the drinks payment</legend>
        <p className="text-xs text-[var(--review-muted)] sm:col-span-3">Enter at least two amounts. Leave unused methods blank. Don’t include the deposit here.</p>
        {drinkMethods.map(option=><label key={option} className="m-0 grid gap-1 text-sm font-bold">
          {option==="cash"?"Cash":option==="pos"?"POS":"Bank transfer"} (₦)
          <input className="w-full" inputMode="numeric" pattern="[1-9][0-9]{0,9}" value={splitInputs[option]} onChange={e=>{
            setSplitInputs(previous=>({...previous,[option]:e.target.value}));setDepositCollected(false);
          }}/>
        </label>)}
      </fieldset>}
      {deposit.state==="ready"&&<div className="grid gap-3 rounded-xl border border-[var(--rule)] bg-[var(--surface-soft)] px-3 py-3">
        <label className="m-0 grid gap-1 text-sm font-bold">How was the deposit paid?
          <select className="w-full" value={depositMethod} onChange={event=>{setDepositMethod(event.target.value as typeof depositMethod);setDepositCollected(false);}}>
            <option value="">Choose a method</option><option value="cash">Cash</option><option value="transfer">Bank transfer</option><option value="pos">POS</option>
          </select>
        </label>
        <label className="m-0 flex min-h-10 items-center gap-2.5 text-sm font-semibold">
          <input className="shrink-0" type="checkbox" disabled={!depositMethod} checked={depositCollected} onChange={event=>setDepositCollected(event.target.checked)} />
          <span>I collected the {formatNaira(depositAmount)} deposit</span>
        </label>
      </div>}
      {deposit.state==="blocked"&&<p role="alert" className="text-sm font-semibold">A deposit price is missing or needs review. Don’t collect payment yet.</p>}
      <button type="button" disabled={busy||!lines.length||!paidValid||deposit.state==="blocked"||(deposit.state==="ready"&&(!depositCollected||!depositMethod))}
        className="primary min-h-12 w-full" onClick={submit}>{busy?"Recording sale…":"Record sale"}</button>
    </section>}

    {message&&<p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{message}</p>}

  </div>;
}
