"use client";

import { useId, useState } from "react";
import { formatNaira } from "@/domain/products";
import { readSaleDepositAgreement, type SaleDepositAgreement } from "@/domain/sale-deposit-quote";

export function DepositAgreementChoice({value,onChange,standardAmount,disabled=false,perPieceOnly=false}:{
  value:SaleDepositAgreement|null|undefined;
  onChange:(value:SaleDepositAgreement|null)=>void;
  standardAmount:number|null;
  disabled?:boolean;
  perPieceOnly?:boolean;
}) {
  const id=useId();
  const [pricing,setPricing]=useState<"fixed"|"custom">(value?.pricing??(value===null?"custom":"fixed"));
  const [refund,setRefund]=useState<"complete-set"|"per-piece">(value?.refundPolicy??"complete-set");
  const [custom,setCustom]=useState(String(value===null?"":value?.customAmount??standardAmount??""));
  function change(p:"fixed"|"custom",r:"complete-set"|"per-piece",amount:string) {
    if(perPieceOnly){r="per-piece";setRefund("per-piece");}
    const valid=/^[1-9]\d{0,9}$/.test(amount)&&Number(amount)<=2147483647;
    onChange(p==="fixed"?{pricing:p,refundPolicy:r}:
      (valid?readSaleDepositAgreement({pricing:p,refundPolicy:r,customAmount:Number(amount)}):null));
  }
  const option="flex min-h-12 cursor-pointer items-center gap-2 rounded-lg border border-[var(--rule)] px-3 py-2 text-sm font-semibold";
  return <fieldset disabled={disabled} className="m-0 min-w-0 space-y-3 rounded-xl border border-[var(--rule)] p-3">
    <legend className="px-1 text-sm font-bold">Deposit</legend>
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Deposit pricing">
      <label className={option}><input type="radio" name={id+"pricing"} checked={pricing==="fixed"} onChange={()=>{setPricing("fixed");change("fixed",refund,custom)}}/> Normal amount</label>
      <label className={option}><input type="radio" name={id+"pricing"} checked={pricing==="custom"} onChange={()=>{setPricing("custom");change("custom",refund,custom)}}/> Enter amount</label>
    </div>
    {pricing==="fixed"?<p className="text-sm text-[var(--review-muted)]">Normal deposit for these bottles and crates{standardAmount!==null?" · "+formatNaira(standardAmount):""}.</p>:
      <div className="space-y-1">
        <label className="block text-sm font-semibold">Deposit amount (₦)
          <input inputMode="numeric" aria-label="Deposit amount" value={custom}
            onChange={e=>{setCustom(e.target.value);change(pricing,refund,e.target.value)}} maxLength={10} className="mt-1 min-h-11 w-full"/>
        </label>
        <p className="text-xs text-[var(--review-muted)]">For this sale only. We work out how much to refund for each bottle and crate.</p>
      </div>}
    {perPieceOnly ? <div className="space-y-2">
      <p className="text-sm">Refund bottles and crates as they come back.</p>
      {refund!=="per-piece" && <button type="button" className="secondary min-h-11" onClick={()=>change(pricing,"per-piece",custom)}>Use this refund method</button>}
    </div> : <div className="space-y-2" role="group" aria-label="How to refund">
      <p className="text-sm font-bold">When will you give the money back?</p>
      <label className={option}><input type="radio" name={id+"refund"} checked={refund==="complete-set"} onChange={()=>{setRefund("complete-set");change(pricing,"complete-set",custom)}}/> When a full set comes back (crate + bottles)</label>
      <label className={option}><input type="radio" name={id+"refund"} checked={refund==="per-piece"} onChange={()=>{setRefund("per-piece");change(pricing,"per-piece",custom)}}/> As bottles or crates come back</label>
    </div>}
    {value===null&&<p role="alert" className="text-sm text-amber-800">Enter a deposit amount greater than ₦0.</p>}
  </fieldset>
}
