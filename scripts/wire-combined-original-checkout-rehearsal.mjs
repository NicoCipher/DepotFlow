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
import {isUuid} from "@/domain/ids";
import type {createClient} from "@/lib/supabase/server";
import type {CompleteReturnChoice} from "@/components/complete-return-control";

export async function rehearsalCompleteReturnOptions(
  client:Awaited<ReturnType<typeof createClient>>,businessId:string,productIds:string[],
):Promise<CompleteReturnChoice[]> {
  if(!canWriteOriginalCheckoutRehearsal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
    process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.GITHUB_ACTIONS,process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,businessId)) return [];
  const requested=new Set(productIds);
  if(!requested.size) return [];
  const {data,error}=await client.rpc("owner_checkout_complete_return_options",{p_business_id:businessId,p_owed_products:[...requested]});
  if(error||!data||typeof data!=="object"||Array.isArray(data)||data.businessId!==businessId||
    !Array.isArray(data.options)||data.options.length>100) throw new Error("Could not verify return choices for this depot.");
  const result:CompleteReturnChoice[]=[];
  const ids=new Set<string>();
  for(const option of data.options){
    if(!option||typeof option!=="object"||Array.isArray(option)) throw new Error("Cannot verify this return choice.");
    const {version,owedProductId,offeredCatalogueId,crateTypeId,incomingPockets,outgoingPockets,
      compatibleBottleIds,incomingStockKeys,offeredLabel,owedLabel}=option;
    if(typeof version!=="number"||!Number.isSafeInteger(version)||version<1||version!==data.version||
      typeof owedProductId!=="string"||!isUuid(owedProductId)||!requested.has(owedProductId)||
      typeof offeredCatalogueId!=="string"||!isUuid(offeredCatalogueId)||typeof crateTypeId!=="string"||!isUuid(crateTypeId)||
      typeof incomingPockets!=="number"||!Number.isSafeInteger(incomingPockets)||incomingPockets<1||incomingPockets>120||
      typeof outgoingPockets!=="number"||!Number.isSafeInteger(outgoingPockets)||outgoingPockets<1||outgoingPockets>120||incomingPockets===outgoingPockets||
      !Array.isArray(compatibleBottleIds)||compatibleBottleIds.length!==1||compatibleBottleIds[0]!==offeredCatalogueId||
      !Array.isArray(incomingStockKeys)||incomingStockKeys.length!==1||typeof incomingStockKeys[0]!=="string"||!incomingStockKeys[0].trim()||
      typeof offeredLabel!=="string"||!offeredLabel.trim()||typeof owedLabel!=="string"||!owedLabel.trim()){
      throw new Error("Cannot verify this return choice.");
    }
    const key=[owedProductId,offeredCatalogueId,crateTypeId].join(":");
    if(ids.has(key)) throw new Error("Cannot verify an ambiguous return choice.");
    ids.add(key);
    result.push({version,owedProductId,offeredCatalogueId,crateTypeId,incomingPockets,outgoingPockets,
      compatibleBottleIds:[offeredCatalogueId],incomingStockKeys:[incomingStockKeys[0]],offeredLabel,owedLabel});
  }
  return result;
}
`);
edit("src/types/database.ts",s=>{
 s=add(s,"      owner_checkout_deposit_rates: {",`      owner_checkout_complete_return_options: {
        Args: { p_business_id: string; p_owed_products: string[] };
        Returns: Json;
      };`);
 return once(s,"      empty_bottle_stock: {\n        Row: {","      empty_bottle_stock: {\n        Row: {\n          business_id: string");
});
edit("src/components/checkout-runtime.ts",s=>{
 s=add(s,'import type { CheckoutDepositRates }','import type {CompleteReturnChoice} from "@/components/complete-return-control";');
 return add(s,"  initialDepositRates?:","  completeReturnChoices?:CompleteReturnChoice[];");
});
edit(sales+"page.tsx",s=>{
 s=add(s,'import { BusinessCheckout }','import {rehearsalCompleteReturnOptions} from "./rehearsal-complete-return-option";');
 return once(s,"    allowSyntheticWrite={allowSyntheticWrite}/>;", "    completeReturnChoices={allowSyntheticWrite?await rehearsalCompleteReturnOptions(supabase,businessId,catalog.products.map(p=>p.id)):[]}\n    allowSyntheticWrite={allowSyntheticWrite}/>;");
});
edit(sales+"original-checkout-rehearsal.tsx",s=>{
 s=add(s,'import type { CheckoutRuntime }','import type {CompleteReturnChoice} from "@/components/complete-return-control";');
 s=once(s,"catalog,depositRates,allowSyntheticWrite}:{","catalog,depositRates,allowSyntheticWrite,completeReturnChoices}:{");
 s=add(s,"  businessId:string;sessionOwnerId:string;businessName:string;","  completeReturnChoices?:CompleteReturnChoice[];");
 s=add(s,"      initialDepositRates:depositRates,","      completeReturnChoices,");
 return once(s,"},[businessId,sessionOwnerId,depositRates,allowSyntheticWrite]);","},[businessId,sessionOwnerId,depositRates,allowSyntheticWrite,completeReturnChoices]);");
});
edit("src/components/sale-builder.tsx",s=>{
 s=add(s,'import { SaleEmptiesStep }','import {matchCheckoutReturns} from "@/domain/complete-return-checkout-bridge";');
 s=add(s,"  let emptiesReview: ReturnType<typeof matchSaleEmpties> | undefined;",`  const swapChoices=runtime.completeReturnChoices??[];
  const observedSwap=draft.emptiesV2.completeReturnSet;
  function currentReturnMatch(candidate:SaleDraft, currentCatalog:SaleCatalog) {
    const observed=candidate.emptiesV2.completeReturnSet;
    if(observed===undefined) return matchSaleEmpties(candidate,currentCatalog);
    const swapChoice=observed&&swapChoices.find(option=>option.version===observed.version &&
      option.owedProductId===observed.owedProductId&&option.offeredCatalogueId===observed.offeredCatalogueId&&option.crateTypeId===observed.crateTypeId);
    if(!observed||!swapChoice) throw new Error("Remove the unavailable swap and review the empty returns.");
    return matchCheckoutReturns(candidate,currentCatalog,{option:swapChoice,observed}).match;
  }`);
 s=once(s,"    emptiesReview = matchSaleEmpties(draft, catalog);","    emptiesReview = currentReturnMatch(draft,catalog);");
 s=once(s,"                      matchSaleEmpties(draft, fresh);","                      currentReturnMatch(draft,fresh);");
 s=add(s,"            onBack={() => update({ step: \"drinks\" })}",`            {...(runtime.kind==="depot"&&(swapChoices.length>0||observedSwap!==undefined)?{
              completeReturnReview:{
                choices:swapChoices.filter(option=>draft.lines.some(line=>line.productId===option.owedProductId&&
                  line.quantity.crates===1&&line.quantity.bottles===0&&line.quantity.fraction===0&&!line.quantity.eighths)),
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
import {rehearsalCompleteReturnOptions} from "./rehearsal-complete-return-option";`);
 s=once(s,`  let actual;
  try{
    empties=matchSaleEmpties(draft,fresh);`,`  let actual;
  let completeReturnSet:ObservedCompleteReturn|undefined;
  try{
    const proposed=draft.emptiesV2.completeReturnSet;
    if(proposed!==undefined){
      const observed=readDraftCompleteReturn(proposed);
      const options=observed?await rehearsalCompleteReturnOptions(supabase,input.businessId,[observed.owedProductId]):[];
      const option=observed&&options.find(choice=>choice.version===observed.version&&choice.owedProductId===observed.owedProductId&&
        choice.offeredCatalogueId===observed.offeredCatalogueId&&choice.crateTypeId===observed.crateTypeId);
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

edit("scripts/test-original-checkout-supabase-ci.mjs",s=>{
 s=add(s,'const route="/businesses/"+depot+"/sales";',` const secondProduct="a7300000-0000-4000-9000-000000000042";
 const secondName=sql("select name from public.products where id='"+secondProduct+"'");
 const secondCrate=sql("select c.name from public.products p join public.crate_types c on c.id=p.crate_type_id where p.id='"+secondProduct+"'");
 const secondBottle=sql("select bottle_type from public.products where id='"+secondProduct+"'");
 const soldBefore=Number(sql("select total_bottles from public.stock where product_id='"+secondProduct+"'"));
 const incomingCrates="a7300000-0000-4000-9000-000000000088";
 const incomingBottles="catalogue-bottle:a7300000-0000-4000-9000-000000000089";
 const receivedCrateCount=()=>Number(sql("select quantity from public.empty_crate_stock where business_id='"+depot+"' and crate_type_id='"+incomingCrates+"'"));
 const receivedBottleCount=()=>Number(sql("select quantity from public.empty_bottle_stock where business_id='"+depot+"' and bottle_type='"+incomingBottles+"'"));
 const beforeCrates=receivedCrateCount(),beforeBottles=receivedBottleCount();`);
 s=add(s,' await screen.getByRole("button",{name:"Next: Empty returns"}).click();',` await screen.getByRole("list",{name:"Available drinks to choose"}).getByRole("button",{name:secondName}).click();
 await screen.getByLabel(/Whole crates/).fill("1");
 await screen.getByRole("button",{name:"Add to sale",exact:true}).click();`);
 s=add(s,' await screen.getByRole("button",{name:"Next: Enter payment"}).click();',` await screen.getByRole("textbox",{name:secondCrate+" empty crates"}).fill("0");
 await screen.getByRole("textbox",{name:"Empty bottles · "+secondBottle}).fill("0");
 const swap=screen.getByRole("region",{name:"Complete crate swap"});
 await swap.getByLabel("Which crate came back?").selectOption({index:1});
 await swap.getByRole("checkbox",{name:/I checked all 20 bottles/}).check();
 await swap.getByRole("button",{name:"Use this swap"}).click();
 await swap.getByRole("status").getByText("Swap added.",{exact:true}).waitFor();
 await screen.getByRole("checkbox",{name:/I checked the counts for the other empty crates and bottles/}).check();`);
 s=once(s,'[["Cash","3500"],["POS","2500"],["Transfer","2500"]]','[["Cash","8500"],["POS","300"],["Transfer","5500"]]');
 s=once(s,'.fill("1000");','.fill("300");');
 s=s.replaceAll("14,500","20,300").replace("storedOpening-500","storedOpening-300");
 s=add(s,' await p.goto(app+route+"/"+info.id+"/receipt");',` assert.equal(Number(sql("select total_bottles from public.stock where product_id='"+secondProduct+"'")),soldBefore-12);
 assert.equal(receivedCrateCount(),beforeCrates+1);
 assert.equal(receivedBottleCount(),beforeBottles+20);\n assert.equal(sql("select count(*) from private.checkout_complete_return_proofs where sale_id='"+info.id+"'"),"1");`);
 s=add(s," const signedOut=await b.newPage();",` const savedSwap=p.getByRole("region",{name:"Complete crate swap"});
 await savedSwap.getByText(/20 Rehearsal return only empty bottles/).waitFor();
 await savedSwap.getByText(/12 bottles/).waitFor();
 assert.equal(await p.getByRole("table",{name:"Drinks purchased"}).getByRole("rowheader").count(),2);
 await p.goto(app+"/businesses/"+depot+"/stock");
 await p.getByRole("heading",{name:"Empty stock",exact:true}).waitFor();
 const emptyStock=p.getByRole("region",{name:"Empty stock"});
 const crateRow=emptyStock.getByRole("listitem").filter({hasText:"Rehearsal 20-pocket crate · 20 pockets"});
 await crateRow.getByText(String(beforeCrates+1),{exact:true}).waitFor();
 const bottleRow=emptyStock.getByRole("listitem").filter({hasText:"Rehearsal return only"});
 await bottleRow.getByText(String(beforeBottles+20),{exact:true}).waitFor();`);
 s=add(s," console.log(\"PASS: original Android-size checkout",` assert.equal(await signedOut.getByText(/Rehearsal return only/).count(),0);
 assert.equal(Number(sql("select count(*) from public.sales where business_id='"+depot+"'")),before+1);`);
 return s;
});
