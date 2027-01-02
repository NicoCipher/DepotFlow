import assert from "node:assert/strict";
import { test } from "node:test";
import { expectedMixedPreviousBalancePayment, expectedBareCrateReceipt, prepareIssuedCrateExactSale, prepareIssuedCrateRehearsalSale, reviewedIssuedCrateDraft, prepareSharedDepotSale, readDepotSaleQuantity, sharedDepotReceiptPath } from "./shared-depot-checkout.ts";
import { emptySaleDraft, type SaleDraft } from "./sale-builder.ts";

const id=(suffix:number)=>"a7300000-0000-4000-9000-"+String(suffix).padStart(12,"0");
const scope={businessId:id(1),sessionOwnerId:id(2)};
const request=id(3);
const recipe: SaleDraft["lines"][number]={
  productId:id(4),
  quantity:{crates:1,fraction:0,bottles:0},
  reviewExpected:{full:8000,half:null,quarter:null,bottle:500,size:20,crate:id(5),returnable:true,bottleType:"radler20",stock:40},
};
function draft(change:Partial<SaleDraft>={}):SaleDraft {
  return {...emptySaleDraft,customerId:id(6),lines:[recipe],step:"review",businessDate:"2026-12-07",
    paid:"8000",oldDebtPaid:"0",paymentMethod:"cash",...change};
}

test("single-method sale preserves the original reviewed terms and selected depot",()=>{
  const d=draft();
  const out=prepareSharedDepotSale(scope,request,d,{});
  assert.equal(out.paid,8000);
  assert.equal(out.paymentMethod,"cash");
  assert.equal(out.businessId,scope.businessId);
  assert.equal(out.sessionOwnerId,scope.sessionOwnerId);
  assert.equal(out.requestId,request);
  assert.equal(out.customerId,d.customerId);
  assert.deepEqual(out.emptiesV2,d.emptiesV2);
  assert.equal(out.lines[0].reviewed.full,8000);
  assert.equal("stock" in out.lines[0].reviewed,false);
  assert.equal(out.deposit,undefined);
  assert.equal(out.previous,undefined);
});

test("sale split, earlier balance and deposit retain separate real methods",()=>{
  const d=draft({
    paid:"7500",oldDebtPaid:"1000",paymentMode:"multi",multiMethods:["cash","pos","transfer"],
    multiReceived:{cash:"3500",pos:"2500",transfer:"2500"},multiOldDebt:{cash:"0",pos:"1000",transfer:"0"},
  });
  const out=prepareSharedDepotSale(scope,request,d,{previousBalance:1900,deposit:{amount:6000,revision:3,method:"transfer"}});
  assert.deepEqual(out.tenders,[{method:"cash",amount:3500},{method:"pos",amount:1500},{method:"transfer",amount:2500}]);
  assert.deepEqual(out.previous,{opening:1900,amount:1000,method:"pos"});
  assert.deepEqual(out.deposit,{amount:6000,revision:3,method:"transfer"});
  assert.equal(out.paid,7500);
  assert.equal(out.paid+out.previous!.amount+out.deposit!.amount,14500);
});

test("two incoming methods with only one applied to drinks do not create a fake drinks split",()=>{
  const d=draft({paid:"8000",oldDebtPaid:"1000",paymentMode:"split",splitCash:"8000",splitTransfer:"1000",splitCashToSale:"8000"});
  const out=prepareSharedDepotSale(scope,request,d,{previousBalance:1900});
  assert.equal(out.paymentMethod,"cash");
  assert.equal(out.tenders,undefined);
  assert.deepEqual(out.previous,{opening:1900,amount:1000,method:"transfer"});
});

test("previous balance paid using multiple methods is not relabelled or silently dropped",()=>{
  const d=draft({
    paid:"7500",oldDebtPaid:"1000",paymentMode:"multi",multiMethods:["cash","pos","transfer"],
    multiReceived:{cash:"3500",pos:"2500",transfer:"2500"},multiOldDebt:{cash:"500",pos:"500",transfer:"0"},
  });
  assert.throws(()=>prepareSharedDepotSale(scope,request,d,{previousBalance:1900}),/split a previous-balance/);
});

test("compatible previous-balance checkout preserves exact reviewed and recovered allocation",()=>{
  const d=draft({paid:"7500",oldDebtPaid:"1000",paymentMode:"multi",multiMethods:["cash","pos","transfer"],
    multiReceived:{cash:"3500",pos:"2500",transfer:"2500"},multiOldDebt:{cash:"500",pos:"500",transfer:"0"}});
  const fullTenders=[{method:"cash",saleAmount:3000,oldDebtAmount:500},
    {method:"pos",saleAmount:2000,oldDebtAmount:500},{method:"transfer",saleAmount:2500,oldDebtAmount:0}];
  const out=prepareSharedDepotSale(scope,request,d,{previousBalance:1900},false,false,false,false,false,false,true);
  assert.deepEqual(out.previous,{opening:1900,amount:1000,method:"mixed",fullTenders});
  assert.deepEqual(expectedMixedPreviousBalancePayment(d),{paid:7500,oldPaid:1000,fullTenders});
  assert.equal(out.paid,7500);
  assert.throws(()=>prepareSharedDepotSale(scope,request,d,{previousBalance:999},false,false,false,false,false,false,true),/Verify the previous balance/);
});
test("unreviewed, overpaid, malformed and duplicate drink lines fail before submitting",()=>{
  assert.throws(()=>prepareSharedDepotSale(scope,request,draft({step:"payment"}),{}),/Review the sale/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,draft({paid:"8001"}),{}),/exceeds/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,draft({lines:[{...recipe,quantity:{crates:0,bottles:0,fraction:0}}]}),{}),/quantities/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,draft({lines:[{...recipe,quantity:{crates:1,bottles:0,fraction:2,eighths:3}}]}),{}),/quantities/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,draft({lines:[recipe,recipe]}),{}),/Review the drinks/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,draft({lines:[{...recipe,reviewExpected:undefined}]}),{}),/current prices and stock/);
});

test("old-balance submission requires a verified amount and rejects invalid deposits",()=>{
  assert.throws(()=>prepareSharedDepotSale(scope,request,draft({oldDebtPaid:"500"}),{}),/Verify the previous balance/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,draft({oldDebtPaid:"500"}),{previousBalance:499}),/Verify the previous balance/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,draft(),{deposit:{amount:0,revision:3,method:"cash"}}),/Confirm the deposit/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,draft(),{deposit:{amount:1000,revision:0,method:"cash"}}),/Confirm the deposit/);
});

test("receipt path is always scoped to the depot and a verified sale id",()=>{
  assert.equal(sharedDepotReceiptPath(id(1),id(7)),`/businesses/${id(1)}/sales/${id(7)}/receipt`);
  assert.throws(()=>sharedDepotReceiptPath("../receipts",id(7)),/could not be verified/);
  assert.throws(()=>sharedDepotReceiptPath(id(1),"bad"),/could not be verified/);
});

test("walk-in selection requires full payment and no account or deposit payment",()=>{
  const guest=draft({customerId:"walk-in",paymentMethod:"transfer"});
  assert.equal(prepareSharedDepotSale(scope,request,guest,{}).paymentMethod,"transfer");
  assert.throws(()=>prepareSharedDepotSale(scope,request,{...guest,paid:"7000"},{}),/full payment/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,guest,{deposit:{amount:1000,revision:1,method:"cash"}}),/full payment/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,{...guest,oldDebtPaid:"500"},{previousBalance:2000}),/full payment/);
});

test("half crate keeps its wholesale price and full bottle count without a whole crate", () => {
  const line: SaleDraft["lines"][number] = { ...recipe, quantity: { crates: 0, fraction: 2, bottles: 0 },
    reviewExpected: { ...recipe.reviewExpected!, size: 12, half: 3350, bottle: 700 } };
  const out=prepareSharedDepotSale(scope,request,draft({lines:[line],paid:"3350"}),{});
  assert.deepEqual(readDepotSaleQuantity(out.lines[0]),line.quantity);
  assert.equal(out.lines[0].reviewed.half,3350);
  assert.equal(out.paid,3350);
  assert.throws(()=>prepareSharedDepotSale(scope,request,draft({lines:[line],paid:"4200"}),{}),/exceeds/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,draft({
    lines:[{...line,reviewExpected:{...line.reviewExpected!,size:15}}],paid:"3350",
  }),{}),/whole number of bottles/);
});

test("legacy whole/bottle inputs and exact 24-pocket eighths remain distinct", () => {
  assert.deepEqual(readDepotSaleQuantity({crates:0,bottles:3}),{crates:0,bottles:3,fraction:0});
  assert.equal(readDepotSaleQuantity({crates:0,bottles:0,fraction:2,eighths:1}),null);
  assert.equal(readDepotSaleQuantity({crates:0,bottles:0,fraction:0,eighths:2}),null);
  const line: SaleDraft["lines"][number] = { ...recipe, quantity: { crates: 0, fraction: 0, eighths: 3, bottles: 0 },
    reviewExpected: { ...recipe.reviewExpected!, size: 24 } };
  const out=prepareSharedDepotSale(scope,request,draft({lines:[line],paid:"3000"}),{});
  assert.deepEqual(readDepotSaleQuantity(out.lines[0]),line.quantity);
});

test("the original depot adapter keeps the rounded quote and wholesale mode in the write payload",()=>{
  const rounded={
    ...recipe,
    priceMode:"wholesale" as const,
    quantity:{crates:1,fraction:0 as const,bottles:4},
    reviewExpected:{...recipe.reviewExpected!,full:10300,half:null,quarter:null,bottle:1100,size:12,stock:24},
  };
  const snapshot=draft({paid:"13740",lines:[rounded]});
  const exact=prepareSharedDepotSale(scope,request,snapshot,{},true);
  assert.equal(exact.lines[0].quotedTotalKobo,"1374000");
  assert.equal(exact.lines[0].mode,"wholesale");
  assert.equal(exact.lines[0].priceVersion,"exact-naira10-per-line-v4");
  assert.equal(prepareSharedDepotSale(scope,request,snapshot,{}).lines[0].quotedTotalKobo,undefined);
  assert.throws(()=>prepareSharedDepotSale(scope,request,{...snapshot,lines:[{...rounded,priceMode:undefined}]},{},true),/reopen each drink/i);
});

test("one-off choice reaches its own intent only when the exact feature is enabled",()=>{
  const chosen=draft({optionalDepositKey:"fixture-confirmed-one-off"});
  const confirmed={deposit:{amount:4500,revision:7,method:"cash" as const,intent:"one-off" as const}};
  assert.throws(()=>prepareSharedDepotSale(scope,request,chosen,confirmed),/not confirmed/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,chosen,{},false,true),/not confirmed/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,draft(),confirmed,false,true),/not confirmed/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,{...chosen,paymentMode:"split"},confirmed,false,true),/one payment method/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,{...chosen,oldDebtPaid:"5"},confirmed,false,true),/old-debt payments/);
  const result=prepareSharedDepotSale(scope,request,chosen,confirmed,false,true);
  assert.deepEqual(result.deposit,{amount:4500,revision:7,method:"cash",intent:"one-off"});
  assert.equal(result.paid,8000);
  assert.equal(result.previous,undefined);
});

test("choosing to owe empties is explicit and doesn't add a deposit payment",()=>{
  const chosen=draft({oweEmptiesKey:'["owe-empties-this-sale-v1","fixture"]'});
  assert.throws(()=>prepareSharedDepotSale(scope,request,chosen,{}),/Confirm the empties owed/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,chosen,{
    deposit:{amount:4500,revision:1,method:"cash"},
  },false,true),/Confirm the empties owed/);
  const result=prepareSharedDepotSale(scope,request,chosen,{},false,true);
  assert.equal(result.emptiesSettlement,"owe-this-sale");
  assert.equal(result.deposit,undefined);
  assert.equal(result.paid,8000);
});

test("split cash and transfer with old debt is blocked only after choosing to owe empties",()=>{
  const checkout=draft({
    lines:[
      {...recipe,quantity:{crates:0,fraction:2,bottles:0},reviewExpected:{...recipe.reviewExpected!,full:18000,half:9000}},
      {...recipe,productId:id(7),quantity:{crates:0,fraction:2,bottles:0},
        reviewExpected:{...recipe.reviewExpected!,full:6000,half:3000,size:12}},
    ],
    paid:"12000",oldDebtPaid:"300",paymentMode:"multi",multiMethods:["cash","transfer"],
    multiReceived:{cash:"8000",transfer:"4300",pos:"0"},
    multiOldDebt:{cash:"0",transfer:"300",pos:"0"},
  });
  const confirmed={previousBalance:7200};
  const withoutChoice=prepareSharedDepotSale(scope,request,checkout,confirmed,false,true);
  assert.deepEqual(withoutChoice.tenders,[{method:"cash",amount:8000},{method:"transfer",amount:4000}]);
  assert.deepEqual(withoutChoice.previous,{opening:7200,amount:300,method:"transfer"});
  assert.throws(()=>prepareSharedDepotSale(scope,request,{
    ...checkout,oweEmptiesKey:'["owe-empties-this-sale-v1","synthetic"]',
  },confirmed,false,true),/Use one payment method for the drinks/);
});

test("the reviewed crate path keeps gross receipts separate and cannot fall through to an ordinary sale",()=>{
  const oweEmptiesKey='["owe-empties-this-sale-v1","fixture"]';
  const held=draft({
    paymentMode:"multi",paymentMethod:"mixed",multiMethods:["cash","transfer"],
    multiReceived:{cash:"5400",transfer:"3000",pos:"0"},oweEmptiesKey,
    issuedCrate:{crateTypeId:id(5),pocketCount:20,family:"IB",observedStock:3,
      cashReceived:"5400",transferReceived:"3000",changeStillOwed:true,emptiesKey:oweEmptiesKey},
  });
  assert.throws(()=>prepareSharedDepotSale(scope,request,held,{}),/exact reviewed crate/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,{...held,issuedCrate:null},{}),/exact reviewed crate/);
  const review=prepareIssuedCrateRehearsalSale(scope,request,held);
  assert.deepEqual(review.tenders,[{method:"cash",amount:5000},{method:"transfer",amount:3000}]);
  assert.equal(review.issuedCrate.cashReceived,"5400");
  assert.equal(review.emptiesSettlement,"owe-this-sale");
  assert.equal(review.previous,undefined);
  assert.equal(review.deposit,undefined);
  assert.throws(()=>prepareIssuedCrateRehearsalSale(scope,request,{...held,oweEmptiesKey:null}),/Review the crate/);
  assert.throws(()=>prepareIssuedCrateRehearsalSale(scope,request,{...held,multiReceived:{...held.multiReceived,cash:"5500"}}),/Review the crate/);
});

test("an issued crate keeps the rounded quote through transport and repeat review",()=>{
  const key='["owe-empties-this-sale-v1","fixture"]';
  const priced={
    ...recipe,priceMode:"wholesale" as const,
    quantity:{crates:1,fraction:0 as const,bottles:4},
    reviewExpected:{...recipe.reviewExpected!,full:10300,half:null,quarter:null,bottle:1100,size:12,stock:24},
  };
  const quote="exact-naira10-per-line-v4";
  const held=draft({
    lines:[priced],paid:"13740",paymentMode:"multi",paymentMethod:"mixed",multiMethods:["cash","transfer"],
    multiReceived:{cash:"9000",transfer:"5000",pos:"0"},oweEmptiesKey:key,
    issuedCrate:{crateTypeId:id(5),pocketCount:12,family:"IB",observedStock:3,
      cashReceived:"9000",transferReceived:"5000",changeStillOwed:true,emptiesKey:key,exactPriceVersion:quote},
  });
  assert.throws(()=>prepareIssuedCrateRehearsalSale(scope,request,held),/Review the crate/);
  assert.throws(()=>prepareIssuedCrateExactSale(scope,request,held,"exact-naira10-up-v3"),/pricing changed/);
  const exact=prepareIssuedCrateExactSale(scope,request,held,quote);
  assert.equal(exact.paid,13740);
  assert.equal(exact.lines[0].quotedTotalKobo,"1374000");
  assert.equal(exact.lines[0].priceVersion,quote);
  assert.equal(exact.lines[0].mode,"wholesale");
  assert.deepEqual(exact.tenders,[{method:"cash",amount:8740},{method:"transfer",amount:5000}]);
  assert.equal(reviewedIssuedCrateDraft(held)?.change.changeOwed,260);
  assert.equal(exact.issuedCrate.exactPriceVersion,quote);
  assert.equal(exact.previous,undefined);
  assert.equal(exact.deposit,undefined);
  assert.equal(reviewedIssuedCrateDraft({...held,lines:[{...priced,priceMode:undefined}]}),null);
  assert.equal(reviewedIssuedCrateDraft({...held,paid:"14700"}),null);
  assert.equal(reviewedIssuedCrateDraft({...held,issuedCrate:{...held.issuedCrate!,exactPriceVersion:"unknown" as never}}),null);
});

test("reproduces the live restriction for a fully paid split with an explicit empties-owed choice", () => {
  const entered = draft({
    paymentMode: "multi", multiMethods: ["cash", "transfer"],
    multiReceived: { cash: "3000", transfer: "5000", pos: "0" },
    multiOldDebt: { cash: "0", transfer: "0", pos: "0" },
  });
  const normal = prepareSharedDepotSale(scope, request, entered, {}, false, true);
  assert.deepEqual(normal.tenders, [{ method: "cash", amount: 3000 }, { method: "transfer", amount: 5000 }]);
  const withOwed = { ...entered, oweEmptiesKey: '["owe-empties-this-sale-v1","fixture"]' };
  assert.throws(() => prepareSharedDepotSale(scope, request, withOwed, {}, false, true), /one payment method/);
  assert.equal(withOwed.oldDebtPaid, "0");
  assert.deepEqual(withOwed.multiReceived, entered.multiReceived);
});

test("verified split capability preserves exact tender legs and owes only the empties for this sale", () => {
  const entered = draft({
    oweEmptiesKey: '["owe-empties-this-sale-v1","fixture"]',
    paymentMode: "multi", multiMethods: ["cash", "transfer"],
    multiReceived: { cash: "3000", transfer: "5000", pos: "0" },
    multiOldDebt: { cash: "0", transfer: "0", pos: "0" },
  });
  const out=prepareSharedDepotSale(scope,request,entered,{},false,true,true);
  assert.equal(out.splitOwedEmptiesReview,entered.oweEmptiesKey);
  assert.deepEqual(out.tenders, [{ method:"cash",amount:3000 },{ method:"transfer",amount:5000 }]);
  assert.equal(out.emptiesSettlement,"owe-this-sale");
  assert.equal(out.previous,undefined);
  assert.equal(out.deposit,undefined);
  assert.throws(()=>prepareSharedDepotSale(scope,request,{...entered,oldDebtPaid:"1"},{},false,true,true),/old-debt payments/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,{...entered,oweEmptiesKey:undefined,optionalDepositKey:"fixture"},{
    deposit:{amount:4500,revision:7,method:"cash",intent:"one-off"},
  },false,true,true),/one payment method/);
});


test("bare crates require the dedicated capability and exact payment, including on restored drafts", () => {
  const extraEmptyCrates=[{crateTypeId:id(11), family:"IB",pocketCount:20,quantity:1,observedAvailable:5}];
  const full=draft({bareCrates:extraEmptyCrates,paymentMode:"multi",multiMethods:["cash","transfer"],
    multiReceived:{cash:"3000",transfer:"5000",pos:"0"},multiOldDebt:{cash:"0",transfer:"0",pos:"0"}});
  assert.throws(()=>prepareSharedDepotSale(scope,request,full,{}),/Review the separate empty crates/);
  const result=prepareSharedDepotSale(scope,request,full,{},false,true,true,true);
  assert.deepEqual(result.bareCrates,extraEmptyCrates);
  assert.deepEqual(expectedBareCrateReceipt(full),{extraEmptyCrates,tenders:result.tenders});
  assert.equal(expectedBareCrateReceipt({...full,bareCrates:null}),null);
  assert.throws(()=>prepareSharedDepotSale(scope,request,{...full,paid:"7000",
    multiReceived:{cash:"2000",transfer:"5000",pos:"0"}},{},false,true,true,true),/full drinks amount/);
});

test("ordinary carry-crate checkout requires its exact capability and preserves actual single or unpaid amount", () => {
 const extraEmptyCrates=[{crateTypeId:id(11),family:"IB",pocketCount:12,quantity:1,observedAvailable:5}];
 const loose=[{...recipe,quantity:{crates:0,fraction:0 as const,bottles:16}}];
 assert.throws(()=>prepareSharedDepotSale(scope,request,draft({bareCrates:extraEmptyCrates,paymentMode:"single"}),{},false,true,true,true,true),/whole crates/);
 for(const [method,paid] of [["cash","8000"],["transfer","3000"],["pos","8000"],["","0"]] as const) {
  const value=draft({lines:loose,bareCrates:extraEmptyCrates,paymentMode:"single",paymentMethod:method,paid});
  assert.throws(()=>prepareSharedDepotSale(scope,request,value,{},false,true,true,true),/separate-crate checkout/);
  const result=prepareSharedDepotSale(scope,request,value,{},false,true,true,true,true);
  assert.equal(result.paid,Number(paid));
  assert.deepEqual(result.bareCrates,extraEmptyCrates);
  assert.equal(result.tenders,undefined);
  const verified=expectedBareCrateReceipt(value);
  assert.deepEqual(verified?.tenders,paid==="0"?[]:[{method,amount:Number(paid)}]);
  assert.deepEqual(verified?.ordinaryPayment,{method:paid==="0"?"not_recorded":method,paid:Number(paid)});
 }
 const value=draft({lines:loose,bareCrates:extraEmptyCrates,paymentMode:"single",paymentMethod:"cash",oldDebtPaid:"500"});
 assert.throws(()=>prepareSharedDepotSale(scope,request,value,{previousBalance:500},false,true,true,true,true),/old-debt/);
 assert.throws(()=>prepareSharedDepotSale(scope,request,{...value,oldDebtPaid:"0"},{deposit:{amount:500,revision:1,method:"cash"}},false,true,true,true,true),/deposit/);
});

test("the one-sale deposit agreement survives translation only when explicitly confirmed",()=>{
  const agreement={pricing:"custom",refundPolicy:"per-piece",customAmount:12500} as const;
  const reviewed={amount:12500,revision:4,method:"cash" as const,agreement};
  const d=draft({depositAgreement:agreement});
  assert.deepEqual(prepareSharedDepotSale(scope,request,d,{deposit:reviewed}).deposit,reviewed);
  assert.throws(()=>prepareSharedDepotSale(scope,request,d,{}),/Confirm the original deposit agreement/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,d,{deposit:{...reviewed,agreement:{...agreement,refundPolicy:"complete-set"}}}),/Confirm the original deposit agreement/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,{...d,depositAgreement:null},{deposit:reviewed}),/Confirm the original deposit agreement/);
  assert.equal(prepareSharedDepotSale(scope,request,{...d,oldDebtPaid:"1000"},{previousBalance:1900,deposit:reviewed}).deposit?.agreement?.refundPolicy,"per-piece");
});

test("combined carry deposit requires exact capability, per-piece agreement and original ordinary payment",()=>{
  const extraEmptyCrates=[{crateTypeId:id(11),family:"NB",pocketCount:20,quantity:1,observedAvailable:5}];
  const loose=[{...recipe,quantity:{crates:0,fraction:0 as const,bottles:16}}];
  const agreement={pricing:"fixed",refundPolicy:"per-piece"} as const;
  const deposit={amount:6500,revision:4,method:"cash" as const,agreement};
  const d=draft({lines:loose,bareCrates:extraEmptyCrates,paymentMode:"single",depositAgreement:agreement});
  assert.throws(()=>prepareSharedDepotSale(scope,request,d,{deposit},false,true,true,true,true),/cannot be combined/);
  const input=prepareSharedDepotSale(scope,request,d,{deposit},false,true,true,true,true,true);
  assert.deepEqual(input.deposit,deposit);
  assert.deepEqual(input.bareCrates,extraEmptyCrates);
  const proof={...d,confirmedCarryDeposit:deposit};
  assert.ok(expectedBareCrateReceipt(proof));
  assert.equal(expectedBareCrateReceipt(d),null);
  assert.equal(expectedBareCrateReceipt({...proof,confirmedCarryDeposit:null}),null);
  assert.equal(expectedBareCrateReceipt({...proof,depositAgreement:undefined}),null);
  const wholeAgreement={pricing:"fixed",refundPolicy:"complete-set"} as const;
  assert.throws(()=>prepareSharedDepotSale(scope,request,{...d,depositAgreement:wholeAgreement},
    {deposit:{...deposit,agreement:wholeAgreement}},false,true,true,true,true,true),/cannot be combined/);
});

test("seller's retail loose-bottle choice survives the ordinary checkout payload and saved draft", async()=>{
  const {FIVE_NAIRA_PRICE_VERSION}=await import("./exact-checkout-review.ts");
  const {readSaleDraft}=await import("./sale-builder.ts");
  const line:SaleDraft["lines"][number]={...recipe,priceMode:"wholesale",confirmedPriceMode:"wholesale",loosePriceMode:"retail",
    quantity:{crates:1,fraction:0,bottles:2},reviewExpected:{...recipe.reviewExpected!,bottle:650}};
  const d=draft({lines:[line],paid:"9300",salePricingChoice:"wholesale",emptiesV2:{...emptySaleDraft.emptiesV2,mode:"actual"}});
  const restored=readSaleDraft(JSON.stringify(d));
  assert.equal(restored.lines[0].loosePriceMode,"retail");
  const out=prepareSharedDepotSale(scope,request,restored,{exactPriceVersion:FIVE_NAIRA_PRICE_VERSION},true);
  assert.equal(out.lines.length,1);
  assert.equal(out.lines[0].loosePriceMode,"retail");
  assert.equal(out.lines[0].quotedTotalKobo,"930000");
  assert.equal(out.lines[0].bottles,2);
  assert.throws(()=>prepareSharedDepotSale(scope,request,d,{},false),/Separate loose-bottle pricing/);
  assert.throws(()=>prepareSharedDepotSale(scope,request,draft({...d,extraEmpties:[]}),{exactPriceVersion:FIVE_NAIRA_PRICE_VERSION},true),/Separate loose-bottle pricing/);
  const normal={...line,loosePriceMode:undefined};
  const normalOut=prepareSharedDepotSale(scope,request,draft({lines:[normal],paid:"8800"}),{exactPriceVersion:FIVE_NAIRA_PRICE_VERSION},true);
  assert.equal("loosePriceMode" in normalOut.lines[0],false);
  assert.equal(normalOut.lines[0].quotedTotalKobo,"880000");
});
