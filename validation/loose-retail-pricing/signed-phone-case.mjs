import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

// Test the real signed checkout after the existing combined and mixed-debt
// rehearsals, with a fixed separately replayed disposable writer fingerprint.
export async function checkLooseRetailPhone({env,sql,app,depot,ownerClient,foreignClient,signIn,pickPrice,captureProof}) {
  if(env.GITHUB_ACTIONS!=="true" || env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY!=="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY" ||
    env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE!=="I_VERIFY_SYNTHETIC_WRITES_ONLY" ||
    env.DEPOTFLOW_TEST_EMPTIES_CHOICES!=="synthetic-only" || env.DEPOTFLOW_EXACT_CHECKOUT_E2E!=="true" ||
    env.DB_URL!=="postgresql://postgres:postgres@127.0.0.1:54322/postgres" || app!=="http://127.0.0.1:3000" ||
    depot!=="a7300000-0000-4000-9000-000000000001") throw new Error("Loose-price proof requires the disposable signed fixture.");
  const source=readFileSync(new URL("../../docs/release-evidence/candidate-depot-loose-retail-pricing.sql",import.meta.url),"utf8");
  const productionPin="90e54cc4f49f07b78d321d451b2df7c8";
  const fixturePin="4a2e2948831af5b3fb42fa055b05adde";
  assert.equal(source.split(productionPin).length,2);
  sql("begin;\n"+source.replace(productionPin,fixturePin)+"\nnotify pgrst,'reload schema';\ncommit;");
  const actor=(await ownerClient.auth.getUser()).data.user?.id;
  assert.match(actor,/^[0-9a-f-]{36}$/);
  const buyer="a7300000-0000-4000-9000-00000000d992";
  const name="Loose Retail Fixture Buyer";
  const drink="a7300000-0000-4000-9000-000000000041";
  const product=JSON.parse(sql(`select json_build_object('name',name,'units',bottles_per_crate) from public.products where business_id='${depot}' and id='${drink}'`));
  assert.ok(Number.isSafeInteger(product.units)&&product.units>2);
  const wholeRate=500*product.units,looseRate=700,stockBefore=product.units+2;
  const total=wholeRate+2*looseRate, ordinary=wholeRate+1000;
  function changePrices(full,bottle){
    sql(`begin; select set_config('request.jwt.claim.sub','${actor}',true);
      alter table public.products disable trigger legacy_scope_business_write;
      alter table public.products disable trigger record_product_selling_price;
      update public.products set full_crate_price=${full},bottle_price=${bottle} where id='${drink}' and business_id='${depot}';
      alter table public.products enable trigger legacy_scope_business_write;
      alter table public.products enable trigger record_product_selling_price;
      commit;`);
  }
  sql(`begin; select set_config('request.jwt.claim.sub','${actor}',true);
    update private.full_checkout_pilot set business_id='${depot}',enabled=true where singleton;
    update private.exact_checkout_gate set business_id='${depot}',price_version='exact-naira5-per-line-v5' where singleton;
    alter table public.customers disable trigger legacy_scope_business_write;
    insert into public.customers(id,business_id,name,phone,empties_deposit_required) values('${buyer}','${depot}','${name}','08000009992',false);
    alter table public.customers enable trigger legacy_scope_business_write;
    alter table public.stock disable trigger legacy_scope_business_write;
    update public.stock set total_bottles=${stockBefore} where business_id='${depot}' and product_id='${drink}';
    alter table public.stock enable trigger legacy_scope_business_write; commit;`);
  changePrices(wholeRate,looseRate);
  let available;
  for(let i=0;i<20;i++){
    available=await ownerClient.rpc("depot_loose_retail_price_available",{p_business_id:depot});
    if(!available.error&&available.data===true)break;
    await delay(250);
  }
  assert.ifError(available?.error);assert.equal(available.data,true);
  const outside=await foreignClient.rpc("depot_loose_retail_price_available",{p_business_id:depot});
  assert.ifError(outside.error);assert.equal(outside.data,false);
  const saleCount=()=>Number(sql(`select count(*) from public.sales where business_id='${depot}' and customer_id='${buyer}'`));
  const stock=()=>Number(sql(`select total_bottles from public.stock where business_id='${depot}' and product_id='${drink}'`));
  const format=n=>"₦"+n.toLocaleString("en-NG");
  // Quantity preview and printed sale receipts deliberately omit grouping.
  const ticket=n=>"₦"+n.toLocaleString("en-NG",{useGrouping:false});
  const checkout="/businesses/"+depot+"/sales";
  const phone=await signIn("rehearsal-owner-a@example.test");
  try{
    const form=phone.getByRole("region",{name:"Original depot checkout"});
    assert.equal((await phone.goto(app+checkout)).status(),200);
    await form.getByRole("button",{name:new RegExp("^"+name+"\\b")}).click();
    await pickPrice(form,"Wholesale");
    const drinkList=form.getByRole("list",{name:"Available drinks to choose"});
    await drinkList.getByRole("button",{name:product.name}).click();
    await form.getByLabel(/Whole crates/).fill("1");
    const addBottle=form.getByRole("button",{name:"Add one wholesale bottle",exact:true});
    const count=form.getByRole("group",{name:"Bottles added at wholesale price",exact:true}).getByLabel("Extra bottles",{exact:true});
    for(let i=1;i<=2;i++){
      await addBottle.click();
      await count.filter({hasText:new RegExp("^"+i+"$")}).waitFor();
    }
    const priceGroup=form.getByRole("group",{name:"Price for loose bottles",exact:true});
    const wholesale=priceGroup.getByRole("button",{name:"Wholesale",exact:true});
    const retail=priceGroup.getByRole("button",{name:"Retail "+format(looseRate)+"/bottle",exact:true});
    const preview=form.getByRole("status",{name:"Selected quantity",exact:true});
    await preview.getByText(ticket(ordinary),{exact:true}).waitFor();
    await captureProof(phone,priceGroup,"loose-rate-wholesale");
    await retail.click();
    await preview.getByText(ticket(total),{exact:true}).waitFor();
    await form.getByRole("group",{name:"Bottles added at retail price",exact:true}).waitFor();
    await captureProof(phone,priceGroup,"loose-rate-retail");
    await wholesale.click();
    await preview.getByText(ticket(ordinary),{exact:true}).waitFor();
    await retail.click();
    await preview.getByText(ticket(total),{exact:true}).waitFor();
    await form.getByRole("button",{name:"Add to sale",exact:true}).click();
    await form.getByRole("button",{name:"Pause",exact:true}).click();
    assert.equal((await phone.reload()).status(),200);
    await form.getByRole("button",{name:"Paused sales 1",exact:true}).click();
    const card=phone.getByRole("listitem").filter({has:phone.getByRole("button",{name:"Resume sale",exact:true})});
    await card.getByText(format(total),{exact:true}).waitFor();
    await card.getByText(/Wholesale crates \+ retail bottles/).waitFor();
    await captureProof(phone,card,"loose-rate-paused");
    await card.getByRole("button",{name:"Resume sale",exact:true}).click();
    await form.getByRole("button",{name:"Next: Empty returns",exact:true}).waitFor();
    // Reopen the saved line; its original choice is selected and can be changed.
    await drinkList.getByRole("button",{name:new RegExp(product.name+"\\b")}).click();
    assert.equal(await retail.getAttribute("aria-pressed"),"true");
    await wholesale.click();await preview.getByText(ticket(ordinary),{exact:true}).waitFor();
    await retail.click();await preview.getByText(ticket(total),{exact:true}).waitFor();
    await form.getByRole("button",{name:"Save quantity",exact:true}).click();
    await form.getByRole("button",{name:"Next: Empty returns",exact:true}).click();
    await form.getByRole("button",{name:"All returned",exact:true}).click();
    await form.getByRole("button",{name:"Next: Enter payment",exact:true}).click();
    await form.getByRole("group",{name:"How the customer paid"}).getByRole("button",{name:"Cash",exact:true}).click();
    await form.getByLabel(/Received for today's sale/).fill(String(total));
    const review=form.getByRole("button",{name:"Review · Collect "+format(total),exact:true});
    // Changing both prices without changing the total must still require review.
    changePrices(wholeRate+200,looseRate-100);
    await review.click();
    await form.getByText("The crate or loose-bottle price changed. Review both prices before continuing.",{exact:true}).waitFor();
    assert.deepEqual([saleCount(),stock()],[0,stockBefore]);
    changePrices(wholeRate,looseRate);
    assert.equal((await phone.reload()).status(),200);
    await review.click();
    await form.getByRole("button",{name:"Continue to save",exact:true}).click();
    await captureProof(phone,form.getByRole("button",{name:"Confirm & save sale",exact:true}),"loose-rate-review");
    const sameRoute=url=>url.pathname===checkout;
    const isSave=req=>req.method()==="POST"&&Boolean(req.headers()["next-action"]);
    let dropped=false;
    const lose=async intercepted=>{
      if(dropped||!isSave(intercepted.request()))return intercepted.continue();
      dropped=true;assert.equal((await intercepted.fetch()).status(),200);await intercepted.abort();
    };
    await phone.route(sameRoute,lose);
    try{
      const failure=phone.waitForEvent("requestfailed",{predicate:req=>sameRoute(new URL(req.url()))&&isSave(req)});
      await form.getByRole("button",{name:"Confirm & save sale",exact:true}).click();await failure;
    } finally {await phone.unroute(sameRoute,lose);}
    assert.deepEqual([saleCount(),stock()],[1,0]);
    // The saved values are frozen even if the current rates change.
    changePrices(wholeRate+200,looseRate-100);
    await form.getByRole("region",{name:"Check interrupted sale",exact:true}).getByRole("button",{name:"Check Sale",exact:true}).click();
    await form.getByRole("heading",{name:"Sale already recorded",exact:true}).waitFor();
    const saved=JSON.parse(sql(`select row_to_json(s) from (select id,request_id,total_amount,paid_amount,verification_token,request_payload from public.sales where business_id='${depot}' and customer_id='${buyer}') s`));
    assert.equal(Number(saved.total_amount),total);assert.equal(Number(saved.paid_amount),total);
    assert.equal(saved.request_payload.lines.length,1);
    assert.equal(saved.request_payload.lines[0].loosePriceMode,"retail");
    assert.equal(sql(`select count(*) from public.sale_items where sale_id='${saved.id}'`),"1");
    assert.deepEqual([saleCount(),stock()],[1,0]);
    const expected={crates:1,crateRate:wholeRate,bottles:2,bottleRate:looseRate,rounding:0};
    const recovery=await ownerClient.rpc("check_business_deposit_sale_request",{p_business_id:depot,p_request_id:saved.request_id,p_close:false});
    assert.ifError(recovery.error);assert.deepEqual(recovery.data.looseRetailItems[0].looseRetailPricing,expected);
    const foreignRecovery=await foreignClient.rpc("check_business_deposit_sale_request",{p_business_id:depot,p_request_id:saved.request_id,p_close:false});
    assert.equal(foreignRecovery.error?.code,"42501");
    await form.getByRole("link",{name:"View original receipt",exact:true}).click();
    const table=phone.getByRole("table",{name:"Drinks purchased",exact:true});
    await table.getByText(new RegExp("1 crate.*"+ticket(wholeRate)+".*wholesale.*2 bottles.*"+ticket(looseRate)+".*retail")).waitFor();
    await captureProof(phone,table,"loose-rate-owner-receipt");
    await phone.evaluate(()=>{
      window.looseRetailPng=[];
      const original=CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText=function(value,x,y,...rest){window.looseRetailPng.push(String(value));return original.call(this,value,x,y,...rest);};
    });
    const png=phone.waitForEvent("download");await phone.getByRole("button",{name:"Save PNG",exact:true}).click();
    assert.match((await png).suggestedFilename(),/\.png$/);
    const drawing=(await phone.evaluate(()=>window.looseRetailPng)).join(" ");
    assert.ok(drawing.includes(ticket(wholeRate))&&drawing.includes(ticket(looseRate))&&drawing.includes("wholesale")&&drawing.includes("retail"));
    const publicProof=await ownerClient.rpc("verify_receipt",{p_token:saved.verification_token});
    assert.ifError(publicProof.error);assert.deepEqual(publicProof.data.items[0].looseRetailPricing,expected);
    const anonContext=await phone.context().browser().newContext({viewport:{width:393,height:852},isMobile:true,hasTouch:true});
    try{
      const anonymous=await anonContext.newPage();
      assert.equal((await anonymous.goto(app+"/verify/"+saved.verification_token)).status(),200);
      const publicTable=anonymous.getByRole("table",{name:"Drinks purchased",exact:true});
      await publicTable.getByText(new RegExp("1 crate.*"+ticket(wholeRate)+".*wholesale.*2 bottles.*"+ticket(looseRate)+".*retail")).waitFor();
      await captureProof(anonymous,publicTable,"loose-rate-public-receipt");
    } finally {await anonContext.close();}

    assert.deepEqual([saleCount(),stock()],[1,0]);
    console.log("PASS: signed phone optional loose retail, edit/clear, pause, equal-total rate review, one committed sale, interrupted recovery, owner/public/PNG receipts.");
  } finally {await phone.context().close();}
}
