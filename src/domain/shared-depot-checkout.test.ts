import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareDisposablePackingSale, prepareRegisteredPackingSale, prepareSharedDepotSale, readDepotSaleQuantity, sharedDepotReceiptPath } from "./shared-depot-checkout.ts";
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

test("disposable carry-crate save keeps exact price and named selection in a distinct lane",()=>{
 const d=draft({
  packing:{customerId:id(6),selected:[{crateTypeId:id(5),quantity:1}]},
  lines:[{...recipe,priceMode:"wholesale",quantity:{crates:0,fraction:0,bottles:1}}],paid:"400",
 });
 const confirmed={exactPricing:true,exactPriceVersion:"exact-naira10-per-line-v4" as const};
 const out=prepareDisposablePackingSale(scope,request,d,confirmed);
 assert.deepEqual(out.selection,[{crateTypeId:id(5),quantity:1}]);
 assert.equal(out.input.lines[0].quotedTotalKobo,"40000");
 assert.throws(()=>prepareSharedDepotSale(scope,request,d,confirmed,true),/carry crate/);
 assert.throws(()=>prepareDisposablePackingSale(scope,request,d,{}),/carry crate/);
 assert.throws(()=>prepareDisposablePackingSale(scope,request,d,{...confirmed,deposit:{method:"cash",revision:1,amount:100}}),/ordinary deposit/);
});

test("paid packing rehearsal keeps two drink tenders separate from the crate deposit",()=>{
 const packing={customerId:id(6),selected:[{crateTypeId:id(5),quantity:1}],deposit:{revision:2,amount:1000,method:"transfer" as const}};
 const d=draft({packing, paid:"400",paymentMode:"multi",multiMethods:["cash","transfer"],
  multiReceived:{cash:"250",transfer:"150",pos:"0"},multiOldDebt:{cash:"0",transfer:"0",pos:"0"},
  lines:[{...recipe,priceMode:"wholesale",quantity:{crates:0,fraction:0,bottles:1}}],
 });
 const confirmed={exactPricing:true,exactPriceVersion:"exact-naira10-per-line-v4" as const};
 const out=prepareDisposablePackingSale(scope,request,d,confirmed);
 assert.equal(out.input.paymentMethod,"mixed");
 assert.deepEqual(out.input.tenders,[{method:"cash",amount:250},{method:"transfer",amount:150}]);
 assert.equal(out.input.deposit,undefined);
 assert.deepEqual(out.packingDeposit,packing.deposit);
 assert.throws(()=>prepareDisposablePackingSale(scope,request,{...d,packing:{...packing,deposit:undefined}},confirmed),/confirmed carry-crate deposit/);
});

test("the rehearsal writer cannot silently drop a frozen ordinary deposit",()=>{
 const paid={customerId:id(6),selected:[{crateTypeId:id(5),quantity:1}],
  deposit:{revision:2,amount:1000,method:"transfer" as const},
  ordinaryDeposit:{revision:3,amount:100,method:"pos" as const}};
 const d=draft({packing:paid,lines:[{...recipe,priceMode:"wholesale",quantity:{crates:0,fraction:0,bottles:1}}],paid:"400"});
 assert.throws(()=>prepareDisposablePackingSale(scope,request,d,
  {exactPricing:true,exactPriceVersion:"exact-naira10-per-line-v4"}),/ordinary deposit/);
});


test("registered packing forwards both frozen deposits separately and never repairs a mismatch",()=>{
 const deposit={revision:2,amount:1000,method:"transfer" as const};
 const ordinaryDeposit={revision:3,amount:100,method:"pos" as const};
 const packing={customerId:id(6),selected:[{crateTypeId:id(5),quantity:1}],deposit,ordinaryDeposit};
 const d=draft({packing,lines:[{...recipe,priceMode:"wholesale",quantity:{crates:0,fraction:0,bottles:1}}],paid:"400"});
 const confirmed={exactPricing:true,exactPriceVersion:"exact-naira10-per-line-v4" as const,deposit:ordinaryDeposit};
 const out=prepareRegisteredPackingSale(scope,request,d,confirmed);
 assert.deepEqual(out.input.deposit,ordinaryDeposit);
 assert.deepEqual(out.ordinaryDeposit,ordinaryDeposit);
 assert.deepEqual(out.packingDeposit,deposit);
 for(const change of [undefined,{...ordinaryDeposit,revision:4},{...ordinaryDeposit,amount:300},{...ordinaryDeposit,method:"cash" as const}])
  assert.throws(()=>prepareRegisteredPackingSale(scope,request,d,{...confirmed,deposit:change}),/Confirm the separate empties deposit/);
 assert.throws(()=>prepareRegisteredPackingSale(scope,request,{...d,packing:{...packing,ordinaryDeposit:undefined}},confirmed),/Confirm the separate empties deposit/);
 assert.throws(()=>prepareRegisteredPackingSale(scope,request,{...d,packing:{...packing,deposit:undefined}},confirmed),/carry crate/i);
});

test("registered, not rehearsal, no-fee packing uses both drinks tenders without demanding a deposit",()=>{
 const packing={customerId:id(6),selected:[{crateTypeId:id(5),quantity:1}]};
 const d=draft({packing, paid:"400",paymentMode:"multi",multiMethods:["cash","transfer"],
  multiReceived:{cash:"250",transfer:"150",pos:"0"},multiOldDebt:{cash:"0",transfer:"0",pos:"0"},
  lines:[{...recipe,priceMode:"wholesale",quantity:{crates:0,fraction:0,bottles:1}}],
 });
 const confirmed={exactPricing:true,exactPriceVersion:"exact-naira10-per-line-v4" as const};
 const out=prepareRegisteredPackingSale(scope,request,d,confirmed);
 assert.deepEqual(out.input.tenders,[{method:"cash",amount:250},{method:"transfer",amount:150}]);
 assert.equal(out.input.deposit,undefined);
 assert.equal(out.packingDeposit,undefined);
 assert.equal(out.ordinaryDeposit,undefined);
 assert.throws(()=>prepareDisposablePackingSale(scope,request,d,confirmed),/confirmed carry-crate deposit/);
});
