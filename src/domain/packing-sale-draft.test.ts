import assert from "node:assert/strict";
import { test } from "node:test";
import { readSaleDraft, emptySaleDraft, changeSaleCustomer, saleSaveConfirmationKey } from "./sale-builder.ts";
import { updateActiveSale, parkActiveSale, readSaleDrafts, emptySaleDrafts } from "./sale-drafts.ts";
import { matchesNoDepositPackingReceipt, matchesPackingReceipt, readPackingDepositQuote, readTestNoDepositPackingItems, readTestPackingReceipt, packingReviewIdentity, packingDepositCheck } from "./packing-sale-draft.ts";
import { prepareSharedDepotSale } from "./shared-depot-checkout.ts";

const id = (n:string)=>`a7300000-0000-4000-9000-${n.padStart(12,"0")}`;
const customerId = id("1");
const packing = {customerId,selected:[{crateTypeId:id("2"),quantity:1}]};
const draft = {...emptySaleDraft,customerId,packing,step:"review" as const};

test("crate selection survives park and reload but does not follow a customer change",()=>{
 const active=updateActiveSale(emptySaleDrafts,null,draft,id("3"));
 const parked=parkActiveSale(active,id("3"),"2026-12-12T21:00:00Z");
 assert.deepEqual(readSaleDrafts(JSON.stringify(parked)).paused[0].draft.packing,packing);
 assert.deepEqual(readSaleDraft(JSON.stringify(draft)).packing,packing);
 assert.equal(changeSaleCustomer(draft,id("4")).packing,undefined);
 assert.notEqual(saleSaveConfirmationKey(draft,0,100),saleSaveConfirmationKey({...draft,packing:undefined},0,100));
});
test("invalid, duplicate or cross-customer data never becomes a drinks-only draft",()=>{
 const corrupt=[{...packing,customerId:id("5")},{...packing,selected:[...packing.selected,...packing.selected]},null];
 for(const value of corrupt){
  const restored=readSaleDraft(JSON.stringify({...draft,packing:value}));
  assert.equal(restored.customerId,customerId);
  assert.equal(restored.packing,"needs_review");
  assert.throws(()=>prepareSharedDepotSale({businessId:id("6"),sessionOwnerId:id("7")},id("8"),restored,{}),/carry crate/);
 }
 assert.throws(()=>prepareSharedDepotSale({businessId:id("6"),sessionOwnerId:id("7")},id("8"),draft,{}),/carry crate/);
 assert.equal(readSaleDraft(JSON.stringify({...draft,packing:undefined})).packing,undefined);
});

test("no-deposit recovery accepts only the exact one-time crate selection",()=>{
 const line={...packing.selected[0],depositTotal:0};
 assert.equal(matchesNoDepositPackingReceipt([line],packing.selected),true);
 for(const wrong of [undefined,[],[{...line,quantity:2}],[{...line,depositTotal:10}],[line,line]])
  assert.equal(matchesNoDepositPackingReceipt(wrong,packing.selected),false);
});

test("test receipt prints only exact named crate lines and rejects paid or duplicate rows",()=>{
 const [{crateTypeId,quantity}]=packing.selected;
 const line={crateTypeId,name:"NB carry crate",quantity,depositTotal:0};
 assert.deepEqual(readTestNoDepositPackingItems([line]),[{id:crateTypeId,name:line.name,quantity}]);
 assert.deepEqual(readTestNoDepositPackingItems([]),[]);
 for(const bad of [[line,line],[{...line,depositTotal:100}],[{...line,name:""}],[{...line,quantity:0}]])
   assert.equal(readTestNoDepositPackingItems(bad),null);
});

test("paid packing confirmation is part of the stored draft and protects receipt recovery",()=>{
 const deposit={revision:3,amount:1000,method:"transfer" as const};
 const paid={...packing,deposit};
 assert.deepEqual(readSaleDraft(JSON.stringify({...draft,packing:paid})).packing,paid);
 assert.equal(readSaleDraft(JSON.stringify({...draft,packing:{...paid,deposit:{...deposit,amount:0}}})).packing,"needs_review");
 const rows=[{...packing.selected[0],depositTotal:1000}];
 const payment={amount:1000,method:"transfer",termsRevision:3};
 assert.equal(matchesPackingReceipt(rows,packing.selected,payment,deposit),true);
 assert.equal(matchesPackingReceipt(rows,packing.selected,{...payment,amount:999},deposit),false);
 assert.equal(matchesPackingReceipt(rows,packing.selected,payment,{...deposit,method:"cash"}),false);
 assert.equal(matchesPackingReceipt(rows,packing.selected,payment),false);
});
test("packing quote cannot replace the customer, crate, or deposit amount",()=>{
 const quote={state:"deposit_due",customerId,amount:1000,termsRevision:1,
   crates:[{...packing.selected[0],unitAmount:1000,amount:1000}]};
 assert.deepEqual(readPackingDepositQuote(quote,customerId,packing.selected),{state:"deposit_due",amount:1000,revision:1});
 for(const bad of [{...quote,customerId:id("4")},{...quote,amount:999},{...quote,crates:[{...quote.crates[0],quantity:2}]}])
   assert.equal(readPackingDepositQuote(bad,customerId,packing.selected),null);
});

test("owner rehearsal receipt shows a separate exact packing deposit or fails closed",()=>{
 const [{crateTypeId,quantity}]=packing.selected;
 const crate={crateTypeId,quantity,name:"NB crate",depositTotal:1000};
 const payment={amount:1000,termsRevision:4,method:"pos"};
 const parsed=readTestPackingReceipt([crate],payment);
 assert.deepEqual(parsed,{items:[{id:crateTypeId,quantity,name:"NB crate"}],deposit:{amount:1000,revision:4,method:"pos"}});
 assert.equal(readTestPackingReceipt([crate],null),null);
 assert.equal(readTestPackingReceipt([{...crate,depositTotal:0}],payment),null);
 assert.equal(readTestPackingReceipt([crate],{...payment,amount:999}),null);
 assert.equal(readTestPackingReceipt([crate],{...payment,method:"mixed"}),null);
 assert.equal(readTestPackingReceipt([crate],{...payment,termsRevision:0}),null);
 assert.equal(readTestPackingReceipt([],payment),null);
 assert.equal(readTestPackingReceipt(null,null),null);
 assert.deepEqual(readTestPackingReceipt([{...crate,depositTotal:0}],null)?.deposit,null);
});

test("carry crate quote and collected confirmation are scoped to the exact review and tender",()=>{
 const scope={businessId:id("8"),ownerId:id("9"),draftId:"active-draft",reviewKey:"reviewed-drinks"};
 const identity=packingReviewIdentity(scope,packing);
 assert.ok(identity);
 const review={identity,quote:{state:"deposit_due" as const,amount:1200,revision:4}};
 const cash=packingDepositCheck(identity,review,"cash");
 assert.deepEqual(cash?.deposit,{amount:1200,revision:4,method:"cash"});
 assert.notEqual(packingDepositCheck(identity,review,"pos")?.key,cash?.key);
 assert.notEqual(packingDepositCheck(identity,{...review,quote:{...review.quote,revision:5}},"cash")?.key,cash?.key);
 assert.notEqual(packingDepositCheck(identity,{...review,quote:{...review.quote,amount:1300}},"cash")?.key,cash?.key);
 for(const change of [{businessId:id("7")},{ownerId:id("7")},{draftId:"another-sale"},{reviewKey:"changed-drinks"}])
   assert.equal(packingDepositCheck(packingReviewIdentity({...scope,...change},packing),review,"cash"),null);
 const replacement={...packing,customerId:id("3")};
 const resized={...packing,selected:[{...packing.selected[0],quantity:2}]};
 for(const change of [replacement,resized,"needs_review"] as const)
   assert.equal(packingDepositCheck(packingReviewIdentity(scope,change),review,"cash"),null);
 assert.equal(packingDepositCheck(identity,review,"mixed"),null);
 assert.equal(packingDepositCheck(identity,{...review,quote:{state:"no_deposit",amount:0}},"cash"),null);
});

test("an ordinary deposit stays in a combined frozen draft, never as carry-crate payment",()=>{
 const deposit={revision:3,amount:1000,method:"transfer" as const};
 const ordinaryDeposit={revision:4,amount:300,method:"pos" as const};
 const combined={...packing,deposit,ordinaryDeposit};
 const restore=(value:unknown)=>readSaleDraft(JSON.stringify({...draft,packing:value})).packing;
 assert.deepEqual(restore(combined),combined);
 assert.equal(restore({...combined,deposit:undefined}),"needs_review");
 assert.equal(restore({...combined,ordinaryDeposit:{...ordinaryDeposit,revision:0}}),"needs_review");
});
