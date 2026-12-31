import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

export async function checkMultiBareCratePhone({
  env,sql,app,second,secondOwner,foreignOwner,phone,form,drink,customer,pickPrice,
}) {
  if (env.GITHUB_ACTIONS!=="true" || env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY!=="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY"
    || env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE!=="I_VERIFY_SYNTHETIC_WRITES_ONLY"
    || env.DB_URL!=="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
    || app!=="http://127.0.0.1:3000" || second!=="a7300000-0000-4000-9000-000000000002"
    || drink!=="a7300000-0000-4000-9000-00000000d912" || customer!=="a7300000-0000-4000-9000-00000000d913")
    throw new Error("Four-crate phone proof requires exact disposable fixtures.");
  // Use the historical split-only installation first. The trigger splice
  // is for this disposable schema only; the deployed guard already calls
  // the existing bare-crate predicate.
  const parts=["historical-installed-split.sql","signed-guard-fixture.sql"].map(file=>{
    const raw=readFileSync(new URL(file,import.meta.url),"utf8");
    return raw.replace(/^begin;$/gm,"").replace(/^commit;\s*$/gm,"");
  });
  sql("begin;\n"+parts.join("\n")+"\nnotify pgrst, 'reload schema';\ncommit;");
  assert.equal(sql("select to_regprocedure('public.owner_ordinary_bare_crate_checkout_available(uuid)') is null"),"t");
  let ready;
  for(let trial=0;trial<12;trial++){
    ready=await secondOwner.rpc("owner_bare_crate_checkout_available",{p_business_id:second});
    if(!ready.error&&ready.data===true) break;
    await delay(250);
  }
  assert.ifError(ready?.error);
  assert.equal(ready?.data,true);
  const outside=await foreignOwner.rpc("owner_bare_crate_checkout_available",{p_business_id:second});
  assert.ifError(outside.error);
  assert.equal(outside.data,false);
  const foreignRequest="a7300000-0000-4000-9000-00000000d929";
  const denied=await foreignOwner.rpc("owner_save_checkout_split_with_bare_crates",{
    p_business_id:second,p_request_id:foreignRequest,p_customer_id:customer,
    p_business_date:"2026-01-01",p_paid:0,p_lines:[],p_returned_crates:[],
    p_returned_bottles:[],p_tenders:[],p_selection:[],p_owes_empties:false,
  });
  assert.equal(denied.error?.code,"42501");
  const hidden=await foreignOwner.rpc("owner_check_checkout_split_with_bare_crates",{
    p_business_id:second,p_request_id:foreignRequest,
  });
  assert.ifError(hidden.error);
  assert.deepEqual(hidden.data,{status:"unknown"});

  const packedType="a7300000-0000-4000-9000-00000000d911";
  const types=[
    [packedType,"Second Test Crate","NBL",12],
    ["a7300000-0000-4000-9000-00000000d921","Fixture IB 20","IB",20],
    ["a7300000-0000-4000-9000-00000000d923","Fixture Guinness 12","Guinness",12],
    ["a7300000-0000-4000-9000-00000000d924","Fixture Guinness 24","Guinness",24],
  ];
  sql(`begin;
    alter table public.crate_types disable trigger legacy_scope_business_write;
    alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
    alter table public.stock disable trigger legacy_scope_business_write;
    insert into public.crate_types (id,business_id,name,empty_family,pocket_count) values
      ${types.slice(1).map(([id,name,family,pockets])=>"('"+id+"','"+second+"','"+name+"','"+family+"',"+pockets+")").join(",")};
    insert into public.empty_crate_stock (business_id,crate_type_id,crate_type,quantity) values
      ${types.map(([id,name])=>"('"+second+"','"+id+"','"+name+"',5)").join(",")}
      on conflict (crate_type_id) do update set quantity=excluded.quantity;
    update public.stock set total_bottles=12 where business_id='${second}' and product_id='${drink}' and total_bottles=0;
    alter table public.crate_types enable trigger legacy_scope_business_write;
    alter table public.empty_crate_stock enable trigger legacy_scope_business_write;
    alter table public.stock enable trigger legacy_scope_business_write;
    commit;`);
  const before=Number(sql(`select count(*) from public.sales where business_id='${second}'`));
  const deposits=Number(sql(`select count(*) from private.sale_deposit_liabilities where business_id='${second}'`));
  const priorOwed=new Map(JSON.parse(sql(`select coalesce(json_agg(json_build_array(crate_type_id,quantity)),'[]'::json)
    from public.crate_obligations where business_id='${second}' and customer_id='${customer}'`)));
  assert.equal(priorOwed.get(packedType),2,"the two preceding signed cases left two crates owed");
  const route="/businesses/"+second+"/sales";
  await phone.goto(app+route);
  await form.getByRole("button",{name:/^Second Empties Customer\b/}).click();
  await pickPrice(form,"Wholesale");
  await form.getByRole("list",{name:"Available drinks to choose"})
    .getByRole("button",{name:/^Second Depot Test Drink 60 cl\b/}).click();
  await form.getByLabel(/Whole crates/).fill("1");
  await form.getByRole("button",{name:"Add to sale",exact:true}).click();
  await form.getByRole("button",{name:"Next: Empty returns",exact:true}).click();
  await form.getByRole("button",{name:"All returned",exact:true}).click();
  await form.getByRole("button",{name:"Next: Enter payment",exact:true}).click();
  await form.getByRole("button",{name:"Multiple methods",exact:true}).click();
  const methods=form.getByRole("group",{name:"Select methods received"});
  for(const [method,amount] of [["Cash",2500],["Transfer",3500]]){
    const option=methods.getByRole("button",{name:method,exact:true});
    if(await option.getAttribute("aria-pressed")!=="true") await option.click();
    await form.getByLabel(method+" received (₦)",{exact:true}).fill(String(amount));
  }
  const picker=form.getByRole("region",{name:"Extra empty crates going out",exact:true});
  for(const [id,name] of types){
    await picker.getByLabel("Choose a crate type",{exact:true}).selectOption(id);
    assert.equal(await picker.getByRole("spinbutton",{name:"Quantity · "+name,exact:true}).inputValue(),"1");
  }
  assert.equal(await picker.getByRole("spinbutton").count(),4);
  await form.getByRole("button",{name:/^Review · Collect /}).click();
  const review=form.getByRole("region",{name:"Extra empty crates owed",exact:true});
  for(const [,name] of types) await review.getByText(new RegExp(name)).waitFor();
  assert.equal(await review.getByRole("listitem").count(),4);
  await form.getByRole("button",{name:"Continue to save",exact:true}).click();

  let dropped=false;
  const atSale=url=>url.pathname===route;
  await phone.route(atSale,async intercepted=>{
    const req=intercepted.request();
    if(dropped||req.method()!=="POST"||!req.headers()["next-action"]) return intercepted.continue();
    dropped=true;
    assert.equal((await intercepted.fetch()).status(),200);
    await intercepted.abort();
  });
  const failed=phone.waitForEvent("requestfailed",{predicate:req=>
    new URL(req.url()).pathname===route&&req.method()==="POST"&&Boolean(req.headers()["next-action"])});
  await form.getByRole("button",{name:"Confirm & save sale",exact:true}).click();
  await failed;
  await phone.unroute(atSale);
  await form.getByRole("region",{name:"Check interrupted sale",exact:true})
    .getByRole("button",{name:"Check Sale",exact:true}).click();
  await form.getByRole("heading",{name:"Sale already recorded",exact:true}).waitFor();
  await form.getByRole("link",{name:"View original receipt",exact:true}).click();
  const saved=phone.getByRole("region",{name:"Saved extra empty crates",exact:true});
  await saved.waitFor();
  assert.equal(await saved.getByRole("listitem").count(),4);
  const readRecorded=()=>JSON.parse(sql(`select json_build_object(
    'count',(select count(*) from public.sales where business_id='${second}'),
    'depositCount',(select count(*) from private.sale_deposit_liabilities where business_id='${second}'),
    'salePaid',(select s.paid_amount from public.sales s join private.checkout_bare_crate_receipts r on r.sale_id=s.id where r.business_id='${second}'),
    'payment',(select tenders from private.checkout_bare_crate_receipts where business_id='${second}'),
    'crates',(select json_agg(json_build_array(l.crate_type_id,e.quantity,o.quantity,l.returned_same_type) order by l.crate_type_id)
      from private.checkout_bare_crate_lines l join private.checkout_bare_crate_receipts r on r.sale_id=l.sale_id
      join public.empty_crate_stock e on e.business_id=r.business_id and e.crate_type_id=l.crate_type_id
      join public.crate_obligations o on o.business_id=r.business_id and o.customer_id=r.customer_id and o.crate_type_id=l.crate_type_id
      where r.business_id='${second}')
  )`));
  const recorded=readRecorded();
  assert.deepEqual(recorded,{
    count:before+1,depositCount:deposits,salePaid:6000,
    payment:[{method:"cash",amount:2500},{method:"transfer",amount:3500}],
    crates:types.map(([id])=>[id,id===packedType?5:4,(priorOwed.get(id)??0)+1,id===packedType?1:0]),
  });
  const recordedRequest=sql(`select request_id from private.checkout_bare_crate_receipts where business_id='${second}'`);
  assert.match(recordedRequest,/^[0-9a-f-]{36}$/);
  const foreignReceipt=await foreignOwner.rpc("owner_check_checkout_split_with_bare_crates",{
    p_business_id:second,p_request_id:recordedRequest,
  });
  assert.ifError(foreignReceipt.error);
  assert.deepEqual(foreignReceipt.data,{status:"unknown"});
  console.log("PASS: signed phone selected four separate empty crate types, posted distinct return and issue movements once, preserved both tenders, and recovered the complete receipt.");

  const beforeUpgrade=await secondOwner.rpc("owner_check_checkout_split_with_bare_crates",{
    p_business_id:second,p_request_id:recordedRequest,
  });
  assert.ifError(beforeUpgrade.error);
  assert.equal(beforeUpgrade.data.status,"saved");
  assert.equal(beforeUpgrade.data.extraEmptyCrates.length,4);
  const originalReceiptUrl=phone.url();

  // Upgrade the already-used split-only schema, keeping its tables and sale.
  // Never install this candidate against any non-disposable database.
  sql(readFileSync(new URL("upgrade-existing-split.sql",import.meta.url),"utf8"));
  sql("notify pgrst, 'reload schema'");
  for(let trial=0;trial<12;trial++){
    ready=await secondOwner.rpc("owner_ordinary_bare_crate_checkout_available",{p_business_id:second});
    if(!ready.error&&ready.data===true) break;
    await delay(250);
  }
  assert.ifError(ready?.error);
  assert.equal(ready.data,true);
  const afterUpgrade=await secondOwner.rpc("owner_check_checkout_split_with_bare_crates",{
    p_business_id:second,p_request_id:recordedRequest,
  });
  assert.ifError(afterUpgrade.error);
  assert.deepEqual(afterUpgrade.data,beforeUpgrade.data);
  const outsideUpgrade=await foreignOwner.rpc("owner_ordinary_bare_crate_checkout_available",{p_business_id:second});
  assert.ifError(outsideUpgrade.error);
  assert.equal(outsideUpgrade.data,false);
  await phone.reload();
  assert.equal(phone.url(),originalReceiptUrl);
  await saved.waitFor();
  assert.equal(await saved.getByRole("listitem").count(),4);
  assert.deepEqual(readRecorded(),recorded,"upgrading and reopening a prior receipt must not change stock, debt, payment or sale count");
  console.log("PASS: signed existing split receipt and exact stock/debt/payment survive in-place ordinary carry-crate upgrade.");
}

// Same signed disposable depot and scoped candidate installation as the
// original split-crate case. New named buyer has no required deposit.
export async function checkOrdinaryCarryCratePhone({env,sql,app,second,secondOwner,phone,form,drink,pickPrice}) {
  if (env.GITHUB_ACTIONS!=="true" || env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY!=="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY"
    || env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE!=="I_VERIFY_SYNTHETIC_WRITES_ONLY"
    || env.DB_URL!=="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
    || app!=="http://127.0.0.1:3000" || second!=="a7300000-0000-4000-9000-000000000002"
    || drink!=="a7300000-0000-4000-9000-00000000d912") throw new Error("Carry-crate phone proof requires exact disposable fixtures.");
  const buyer="a7300000-0000-4000-9000-00000000d939";
  const crate="a7300000-0000-4000-9000-00000000d911";
  const available=await secondOwner.rpc("owner_ordinary_bare_crate_checkout_available",{p_business_id:second});
  assert.ifError(available.error);
  assert.equal(available.data,true);
  sql(`begin;
    alter table public.customers disable trigger legacy_scope_business_write;
    alter table public.stock disable trigger legacy_scope_business_write;
    insert into public.customers(id,business_id,name,phone,empties_deposit_required)
      values('${buyer}','${second}','Carry Crate Buyer','08000000939',false);
    update public.stock set total_bottles=12 where business_id='${second}' and product_id='${drink}';
    alter table public.customers enable trigger legacy_scope_business_write;
    alter table public.stock enable trigger legacy_scope_business_write;
    commit;`);
  const countBefore=Number(sql(`select count(*) from public.sales where business_id='${second}'`));
  const crateBefore=Number(sql(`select quantity from public.empty_crate_stock where business_id='${second}' and crate_type_id='${crate}'`));
  const route="/businesses/"+second+"/sales";
  await phone.goto(app+route);
  await form.getByRole("list",{name:"Choose a customer",exact:true}).getByRole("button",{name:/^Carry Crate Buyer\b/}).click();
  // The installed legacy wholesale path intentionally rejects loose bottles;
  // choose the ordinary retail mode to exercise actual loose-bottle checkout.
  await pickPrice(form,"Retail");
  await form.getByRole("list",{name:"Available drinks to choose"}).getByRole("button",{name:/^Second Depot Test Drink 60 cl\b/}).click();
  await form.locator("#sale-bottles").fill("8");
  await form.getByRole("button",{name:"Add to sale",exact:true}).click();
  await form.getByRole("button",{name:"Next: Empty returns",exact:true}).click();
  await form.getByRole("button",{name:"Nothing returned",exact:true}).click();
  const carry=form.getByRole("region",{name:"Did the customer take a crate?",exact:true});
  await carry.getByLabel("Choose a crate type",{exact:true}).selectOption(crate);
  assert.equal(await carry.getByRole("spinbutton").inputValue(),"1");
  await form.getByText("Crates the customer owes: 1.",{exact:true}).waitFor();
  const owe=form.getByRole("button",{name:"Let customer owe the empties",exact:true});
  if(await owe.isVisible()) await owe.click();
  else {
    const continueWithout=form.getByRole("button",{name:"Continue without deposit",exact:true});
    if(await continueWithout.isVisible()) await continueWithout.click();
    else await form.getByRole("button",{name:"Next: Enter payment",exact:true}).click();
  }
  await form.getByRole("group",{name:"How the customer paid"}).getByRole("button",{name:"Cash",exact:true}).click();
  await form.getByRole("button",{name:"Full",exact:true}).click();
  await form.getByRole("button",{name:/^Review · Collect /}).click();
  await form.getByRole("region",{name:"Extra empty crates owed",exact:true}).getByText("Second Test Crate",{exact:false}).waitFor();
  await form.getByRole("button",{name:"Continue to save",exact:true}).click();
  let dropped=false;
  const match=url=>url.pathname===route;
  const lost=async intercepted=>{
    const req=intercepted.request();
    if(dropped||req.method()!=="POST"||!req.headers()["next-action"]) return intercepted.continue();
    dropped=true;
    assert.equal((await intercepted.fetch()).status(),200);
    await intercepted.abort();
  };
  await phone.route(match,lost);
  try {
    const failure=phone.waitForEvent("requestfailed",{predicate:req=>new URL(req.url()).pathname===route&&req.method()==="POST"&&Boolean(req.headers()["next-action"])});
    await form.getByRole("button",{name:"Confirm & save sale",exact:true}).click();
    await failure;
  } finally { await phone.unroute(match,lost); }
  await form.getByRole("region",{name:"Check interrupted sale",exact:true}).getByRole("button",{name:"Check Sale",exact:true}).click();
  await form.getByRole("heading",{name:"Sale already recorded",exact:true}).waitFor();
  await form.getByRole("link",{name:"View original receipt",exact:true}).click();
  const saved=phone.getByRole("region",{name:"Saved extra empty crates",exact:true});
  await saved.getByText("1 × NBL · 12 pockets",{exact:true}).waitFor();
  assert.equal(Number(sql(`select count(*) from public.sales where business_id='${second}'`)),countBefore+1);
  assert.equal(Number(sql(`select total_bottles from public.stock where business_id='${second}' and product_id='${drink}'`)),4);
  assert.equal(Number(sql(`select quantity from public.empty_crate_stock where business_id='${second}' and crate_type_id='${crate}'`)),crateBefore-1);
  assert.equal(Number(sql(`select quantity from public.crate_obligations where business_id='${second}' and customer_id='${buyer}' and crate_type_id='${crate}'`)),1);
  assert.equal(Number(sql(`select quantity from public.bottle_obligations where business_id='${second}' and customer_id='${buyer}' and bottle_type='Second Test Bottle'`)),8);
  assert.deepEqual(JSON.parse(sql(`select json_build_array(s.total_amount,s.paid_amount,s.payment_method,b.tenders)
      from public.sales s join private.checkout_bare_crate_receipts b on b.sale_id=s.id where b.customer_id='${buyer}'`)),
    [4000,4000,"cash",[{method:"cash",amount:4000}]]);
  console.log("PASS: signed phone recorded eight loose bottles and one carry crate with ordinary cash, and recovered the exact receipt after losing the response.");
}
