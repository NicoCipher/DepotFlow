import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

// Run after the historical signed checkout cases, on the same disposable
// database. The signed writer includes the already reviewed walk-in order fix.
export async function checkCustomDepositPhone({env,sql,app,depot,ownerClient,foreignClient,signIn,pickPrice}) {
  if (env.GITHUB_ACTIONS!=="true" ||
      env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY!=="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY" ||
      env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE!=="I_VERIFY_SYNTHETIC_WRITES_ONLY" ||
      env.DEPOTFLOW_TEST_EMPTIES_CHOICES!=="synthetic-only" ||
      env.DEPOTFLOW_EXACT_CHECKOUT_E2E!=="true" ||
      env.DB_URL!=="postgresql://postgres:postgres@127.0.0.1:54322/postgres" ||
      app!=="http://127.0.0.1:3000" || depot!=="a7300000-0000-4000-9000-000000000001") {
    throw new Error("Custom deposit proof requires the exact disposable fixture.");
  }
  const source=readFileSync(new URL("candidate-composed-deposit-agreement.sql",import.meta.url),"utf8");
  const productionPin="8e600a9922eed9239e7659c47b31a41b";
  const fixturePin="89bd6b9772a42aba17560f869295a2cd";
  assert.equal(source.split(productionPin).length,2);
  // This is a separately verified fixture hash, not a runtime-discovered
  // substitution. All other definition pins remain identical and mandatory.
  sql(source.replace(productionPin,fixturePin));
  sql("notify pgrst, 'reload schema'");
  let available;
  for(let i=0;i<20;i++){
    available=await ownerClient.rpc("owner_deposit_agreement_available",{p_business_id:depot});
    if(!available.error) break;
    await delay(250);
  }
  assert.ifError(available?.error);
  assert.equal(available?.data,true);
  const outside=await foreignClient.rpc("owner_deposit_agreement_available",{p_business_id:depot});
  assert.ifError(outside.error);
  assert.equal(outside.data,false);

  const drink="a7300000-0000-4000-9000-000000000041";
  const buyer="a7300000-0000-4000-9000-00000000d961";
  const item=JSON.parse(sql(`select json_build_object('name',name,'crate',crate_type_id,
    'units',bottles_per_crate,'price',full_crate_price,'bottle',bottle_type) from public.products
    where id='${drink}' and business_id='${depot}'`));
  assert.ok(Number.isSafeInteger(item.units)&&item.units>1&&Number.isSafeInteger(item.price)&&item.price>0);
  assert.match(item.bottle,/^[A-Za-z0-9 -]+$/);
  const {data:rates,error:rateError}=await ownerClient.rpc("owner_checkout_deposit_rates",{p_business_id:depot});
  assert.ifError(rateError);
  const rate=rates.crates.find(row=>row.crateTypeId===item.crate);
  assert.ok(Number.isSafeInteger(rate?.completeAmount)&&rate.completeAmount>0);
  assert.ok(Number.isSafeInteger(rate?.crateOnlyAmount)&&rate.crateOnlyAmount>0);
  assert.ok(Number.isSafeInteger(rates.bottleAmount)&&rates.bottleAmount>0);
  sql(`begin;
    alter table public.customers disable trigger legacy_scope_business_write;
    insert into public.customers(id,name,phone,business_id,empties_deposit_required)
      values ('${buyer}','Custom Deposit Fixture','08000009961','${depot}',true);
    alter table public.customers enable trigger legacy_scope_business_write;
    alter table public.stock disable trigger legacy_scope_business_write;
    update public.stock set total_bottles=${item.units*2} where business_id='${depot}' and product_id='${drink}';
    alter table public.stock enable trigger legacy_scope_business_write;
    update private.exact_checkout_gate set business_id='${depot}',price_version='exact-naira5-per-line-v5' where singleton;
    commit;`);
  const state=()=>JSON.parse(sql(`select json_build_array(
    (select count(*) from public.sales where business_id='${depot}' and customer_id='${buyer}'),
    (select total_bottles from public.stock where business_id='${depot}' and product_id='${drink}'),
    (select count(*) from private.sale_deposit_liabilities l join public.sales s on s.id=l.sale_id where s.business_id='${depot}' and s.customer_id='${buyer}'))`));
  const format=x=>"₦"+x.toLocaleString("en-NG");
  const phone=await signIn("rehearsal-owner-a@example.test");
  try {
    const route="/businesses/"+depot+"/sales";
    assert.equal((await phone.goto(app+route)).status(),200);
    const form=phone.getByRole("region",{name:"Original depot checkout"});
    await form.getByRole("button",{name:/Custom Deposit Fixture/}).click();
    await pickPrice(form,"Wholesale");
    await form.getByRole("list",{name:"Available drinks to choose"}).getByRole("button",{name:item.name}).click();
    await form.getByLabel(/Whole crates/).fill("1");
    await form.getByRole("button",{name:"Add to sale",exact:true}).click();
    await form.getByRole("button",{name:"Next: Empty returns",exact:true}).click();
    await form.getByRole("button",{name:"Nothing returned",exact:true}).click();
    await form.getByRole("button",{name:"Next: Enter payment",exact:true}).click();
    await form.getByRole("group",{name:"How the customer paid"}).getByRole("button",{name:"Cash",exact:true}).click();
    await form.getByRole("button",{name:"Full",exact:true}).click();
    await form.getByRole("button",{name:/^Review · Collect /}).click();
    const choice=form.getByRole("group",{name:"Deposit",exact:true});
    await choice.waitFor();
    const custom=choice.getByRole("radio",{name:"Enter amount",exact:true});
    await custom.check();
    const input=choice.getByRole("textbox",{name:"Deposit amount",exact:true});
    assert.equal(await input.count(),1,"Custom must require just one amount");
    assert.equal(await choice.getByRole("textbox").count(),1);
    await input.fill("0");
    await choice.getByRole("alert").waitFor();
    const proceed=form.getByRole("button",{name:"Continue to save",exact:true});
    assert.equal(await proceed.isDisabled(),true);
    const amount=5001;
    await input.fill(String(amount));
    await choice.getByRole("radio",{name:"As bottles or crates come back",exact:true}).check();
    await choice.getByRole("radio",{name:"When a full set comes back (crate + bottles)",exact:true}).check();
    assert.equal(await input.inputValue(),String(amount));
    await choice.getByRole("radio",{name:"As bottles or crates come back",exact:true}).check();
    const collected=form.getByRole("region",{name:"Collection breakdown",exact:true});
    await collected.getByLabel("How was the deposit paid?").selectOption("transfer");
    await collected.getByRole("checkbox",{name:"I collected the "+format(amount)+" deposit",exact:true}).check();
    const before=state();
    assert.deepEqual(before,[0,item.units*2,0]);
    await proceed.click();
    assert.deepEqual(state(),before,"Review and payment acknowledgement must not write");
    const isSave=req=>req.method()==="POST"&&Boolean(req.headers()["next-action"]);
    let dropped=false;
    const intercept=async intercepted=>{
      if(dropped||!isSave(intercepted.request())) return intercepted.continue();
      dropped=true;
      assert.equal((await intercepted.fetch()).status(),200);
      await intercepted.abort();
    };
    const sameRoute=url=>url.pathname===route;
    await phone.route(sameRoute,intercept);
    const responseLost=phone.waitForEvent("requestfailed",{predicate:req=>sameRoute(new URL(req.url()))&&isSave(req)});
    await form.getByRole("button",{name:"Confirm & save sale",exact:true}).click();
    await responseLost;
    await phone.unroute(sameRoute,intercept);
    assert.equal(dropped,true);
    const after=state();
    assert.deepEqual(after,[1,item.units,1]);
    await form.getByRole("region",{name:"Check interrupted sale",exact:true})
      .getByRole("button",{name:"Check Sale",exact:true}).click();
    await phone.getByRole("heading",{name:"Sale already recorded",exact:true}).waitFor();
    await phone.getByRole("link",{name:"View original receipt",exact:true}).click();
    await phone.getByRole("heading",{name:"Sale receipt",exact:true}).waitFor();
    const receipt=phone.getByRole("region",{name:"Payment breakdown",exact:true});
    await receipt.getByText("Custom amount",{exact:true}).waitFor();
    await receipt.getByText("As each piece returns",{exact:true}).waitFor();
    // Sale receipts deliberately use ungrouped whole-naira numbers, unlike checkout.
    // Match the actual deposit row instead of an unrelated matching total.
    await receipt.locator("dl > div").filter({has:phone.getByText("Refundable deposit",{exact:true})})
      .getByText("₦"+String(amount),{exact:true}).waitFor();
    await phone.getByRole("region",{name:"Receipt sharing",exact:true}).waitFor();
    assert.deepEqual(state(),after,"Recovered sale must not post again");
    const saved=JSON.parse(sql(`select json_build_object('sale',s.id,'token',s.verification_token,'total',s.total_amount,'paid',s.paid_amount,
      'amount',l.amount,'method',l.payment_method,'agreement',l.agreement,'components',l.components)
      from public.sales s join private.sale_deposit_liabilities l on l.sale_id=s.id and l.business_id=s.business_id
      where s.business_id='${depot}' and s.customer_id='${buyer}'`));
    assert.equal(saved.amount,amount);
    assert.equal(saved.method,"transfer");
    assert.equal(saved.paid,saved.total);
    assert.deepEqual(saved.agreement,{pricing:"custom",refundPolicy:"per-piece",customAmount:amount});
    const publicContext=await phone.context().browser().newContext({viewport:{width:393,height:852},isMobile:true,hasTouch:true});
    try {
      const copy=await publicContext.newPage();
      assert.equal((await copy.goto(app+"/verify/"+saved.token)).status(),200);
      const breakdown=copy.getByRole("region",{name:"Payment breakdown",exact:true});
      await breakdown.getByText("Custom amount",{exact:true}).waitFor();
      await breakdown.getByText("As each piece returns",{exact:true}).waitFor();
      await breakdown.locator("dl > div").filter({has:copy.getByText("Refundable deposit",{exact:true})})
        .getByText("₦"+String(amount),{exact:true}).waitFor();
    } finally { await publicContext.close(); }

    const crate=saved.components.find(row=>row.kind==="bare-crate");
    const bottles=saved.components.find(row=>row.kind==="loose-bottle");
    assert.equal(crate.quantity,1);
    assert.equal(bottles.quantity,item.units);
    assert.equal(crate.customAmount+bottles.customAmount,amount);
    const returnPart=(kind,crates,bottleCount,expectedCrates,expectedBottles)=>({
      p_business_id:depot,p_customer_id:buyer,p_sale_id:saved.sale,p_product_id:drink,p_request_id:randomUUID(),
      p_parts:[{kind,crates,bottles:bottleCount,expectedCrates,expectedBottles}],
    });
    const first=returnPart("loose-bottle",0,1,0,item.units);
    const denied=await foreignClient.rpc("record_customer_deposit_return",first);
    assert.equal(denied.error?.code,"42501");
    const returned=await ownerClient.rpc("record_customer_deposit_return",first);
    assert.ifError(returned.error);
    assert.equal(returned.data.refundDue,Math.floor(bottles.customAmount/item.units));
    const retry=await ownerClient.rpc("record_customer_deposit_return",first);
    assert.ifError(retry.error);
    assert.deepEqual(retry.data,returned.data);
    const rest=await ownerClient.rpc("record_customer_deposit_return",
      returnPart("loose-bottle",0,item.units-1,0,item.units-1));
    assert.ifError(rest.error);
    const crateReturn=await ownerClient.rpc("record_customer_deposit_return",returnPart("bare-crate",1,0,1,0));
    assert.ifError(crateReturn.error);
    assert.equal(returned.data.refundDue+rest.data.refundDue+crateReturn.data.refundDue,amount);
    assert.deepEqual(state(),after);
    console.log("PASS: signed custom single-amount phone checkout, lost-response recovery, and exact per-piece return credits.");
  } finally {
    await phone.context().close();
  }
}
