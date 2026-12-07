// Apply only to the pinned, disposable original-checkout rehearsal tree.
import fs from "node:fs";
import assert from "node:assert/strict";

assert.equal(process.env.GITHUB_ACTIONS,"true");
assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,"http://127.0.0.1:54321");
assert.equal(process.env.DB_URL,"postgresql://postgres:postgres@127.0.0.1:54322/postgres");

const write=(p,s)=>fs.writeFileSync(p,s);
const once=(s,a,b)=>{
 assert.equal(s.split(a).length,2,"Original checkout anchor changed: "+a);
 return s.replace(a,()=>b);
};
const edit=(p,fn)=>write(p,fn(fs.readFileSync(p,"utf8")));
const add=(s,target,extra)=>once(s,target,extra+"\n"+target);
const sales="src/app/businesses/[businessId]/sales/";
write(sales+"rehearsal-complete-return-option.ts",`import "server-only";
import {canWriteOriginalCheckoutRehearsal} from "@/domain/original-checkout-rehearsal";
import type {CompleteReturnChoice} from "@/components/complete-return-control";

// Temporary fixture authority. This module cannot offer or authorize swaps
// in any hosted environment. Postgres independently verifies its rule and stock.
export function rehearsalCompleteReturnOption(businessId:string):CompleteReturnChoice|null {
  if(!canWriteOriginalCheckoutRehearsal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
    process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.GITHUB_ACTIONS,process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,businessId)) return null;
  const raw=process.env.DEPOTFLOW_COMPLETE_SWAP_FIXTURE_VERSION;
  if(!raw||!/^\\d+$/.test(raw)) return null;
  const version=Number(raw);
  if(!Number.isSafeInteger(version)||version<1) return null;
  const offeredCatalogueId="a7300000-0000-4000-9000-000000000089";
  return {version,owedProductId:"a7300000-0000-4000-9000-000000000042",
    crateTypeId:"a7300000-0000-4000-9000-000000000088",offeredCatalogueId,
    outgoingPockets:12,incomingPockets:20,compatibleBottleIds:[offeredCatalogueId],
    incomingStockKeys:["catalogue-bottle:"+offeredCatalogueId],
    offeredLabel:"Rehearsal return only",owedLabel:"Rehearsal Goldberg reference"};
}
`);
edit("src/components/checkout-runtime.ts",s=>{
 s=add(s,'import type { CheckoutDepositRates }','import type {CompleteReturnChoice} from "@/components/complete-return-control";');
 return add(s,"  initialDepositRates?:","  completeReturnChoice?:CompleteReturnChoice|null;");
});
edit(sales+"page.tsx",s=>{
 s=add(s,'import { BusinessCheckout }','import {rehearsalCompleteReturnOption} from "./rehearsal-complete-return-option";');
 return once(s,"    allowSyntheticWrite={allowSyntheticWrite}/>;", "    completeReturnChoice={allowSyntheticWrite?rehearsalCompleteReturnOption(businessId):null}\n    allowSyntheticWrite={allowSyntheticWrite}/>;");
});
edit(sales+"original-checkout-rehearsal.tsx",s=>{
 s=add(s,'import type { CheckoutRuntime }','import type {CompleteReturnChoice} from "@/components/complete-return-control";');
 s=once(s,"catalog,depositRates,allowSyntheticWrite}:{","catalog,depositRates,allowSyntheticWrite,completeReturnChoice}:{");
 s=add(s,"  businessId:string;sessionOwnerId:string;businessName:string;","  completeReturnChoice?:CompleteReturnChoice|null;");
 s=add(s,"      initialDepositRates:depositRates,","      completeReturnChoice,");
 return once(s,"},[businessId,sessionOwnerId,depositRates,allowSyntheticWrite]);","},[businessId,sessionOwnerId,depositRates,allowSyntheticWrite,completeReturnChoice]);");
});
edit("src/components/sale-builder.tsx",s=>{
 s=add(s,'import { SaleEmptiesStep }','import {matchCheckoutReturns} from "@/domain/complete-return-checkout-bridge";');
 s=add(s,"  let emptiesReview: ReturnType<typeof matchSaleEmpties> | undefined;",`  const swapChoice=runtime.completeReturnChoice;
  const observedSwap=draft.emptiesV2.completeReturnSet;
  function currentReturnMatch(candidate:SaleDraft, currentCatalog:SaleCatalog) {
    const observed=candidate.emptiesV2.completeReturnSet;
    if(observed===undefined) return matchSaleEmpties(candidate,currentCatalog);
    if(!observed||!swapChoice) throw new Error("Remove the unavailable swap and review the empty returns.");
    return matchCheckoutReturns(candidate,currentCatalog,{option:swapChoice,observed}).match;
  }`);
 s=once(s,"    emptiesReview = matchSaleEmpties(draft, catalog);","    emptiesReview = currentReturnMatch(draft,catalog);");
 s=once(s,"                      matchSaleEmpties(draft, fresh);","                      currentReturnMatch(draft,fresh);");
 s=add(s,"            onBack={() => update({ step: \"drinks\" })}",`            {...(runtime.kind==="depot"&&(swapChoice||observedSwap!==undefined)?{
              completeReturnReview:{
                choices:swapChoice&&draft.lines.some(line=>line.productId===swapChoice.owedProductId&&
                  line.quantity.crates===1&&line.quantity.bottles===0&&line.quantity.fraction===0&&!line.quantity.eighths)?[swapChoice]:[],
                confirmed:observedSwap??null,
                invalid:observedSwap===null,
                onConfirm:observed=>update({emptiesV2:{...draft.emptiesV2,completeReturnSet:observed}}),
                onRemove:()=>update({emptiesV2:{...draft.emptiesV2,completeReturnSet:undefined}}),
              },
            }:{})}`);
 return s;
});
edit("src/components/sale-empties-step.tsx",s=>{
 s=add(s,"    confirmed:ObservedCompleteReturn|null;","    invalid?:boolean;");
 s=add(s,"    if(!confirmedSwap) return matchSaleEmpties(candidate,catalog);",
   '    if(completeReturnReview?.invalid) throw new Error("Remove the unavailable swap and check the empties again.");');
 s=add(s,'      {confirmedSwap && <p id="confirmed-swap-mode-note"',`      {completeReturnReview?.invalid && <div role="alert" className="space-y-2 text-sm">
        <p>This saved crate swap is no longer valid.</p>
        <button type="button" className="secondary min-h-11" onClick={completeReturnReview.onRemove}>Remove swap</button>
      </div>}`);
 return s;
});
edit(sales+"actions.ts",s=>{
 s=add(s,'import { actualSaleEmpties,',`import {matchCheckoutReturns,type ObservedCompleteReturn} from "@/domain/complete-return-checkout-bridge";
import {readDraftCompleteReturn} from "@/domain/sale-builder";
import {rehearsalCompleteReturnOption} from "./rehearsal-complete-return-option";`);
 s=once(s,`  let actual;
  try{
    empties=matchSaleEmpties(draft,fresh);`,`  let actual;
  let completeReturnSet:ObservedCompleteReturn|undefined;
  try{
    const proposed=draft.emptiesV2.completeReturnSet;
    if(proposed!==undefined){
      const observed=readDraftCompleteReturn(proposed);
      const option=rehearsalCompleteReturnOption(input.businessId);
      if(!observed||!option) return rejectBeforeWrite("Remove the unavailable swap and review the empty returns.");
      const result=matchCheckoutReturns(draft,fresh,{option,observed});
      empties=result.match;
      actual=result.actual;
      completeReturnSet=result.completeReturnSet;
    }else{
      empties=matchSaleEmpties(draft,fresh);
      actual=actualSaleEmpties(draft,fresh);
    }`);
 s=once(s,"    assertSaleEmptiesResolved(empties);\n    actual=actualSaleEmpties(draft,fresh);","    assertSaleEmptiesResolved(empties);");
 return add(s,"      expected:line.reviewExpected,","      ...(completeReturnSet?.owedProductId===line.productId?{completeReturnSet}:{}),");
});
console.log("Prepared original checkout swap transport for the disposable browser rehearsal only.");
