import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

export async function checkCombinedCarryDepositPhone({env,sql,app,depot,ownerClient,foreignClient,signIn,pickPrice}) {
  if(env.GITHUB_ACTIONS!=="true" || env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY!=="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY" ||
     env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE!=="I_VERIFY_SYNTHETIC_WRITES_ONLY" ||
     env.DEPOTFLOW_TEST_EMPTIES_CHOICES!=="synthetic-only" || env.DEPOTFLOW_EXACT_CHECKOUT_E2E!=="true" ||
     env.DB_URL!=="postgresql://postgres:postgres@127.0.0.1:54322/postgres" ||
     app!=="http://127.0.0.1:3000" || depot!=="a7300000-0000-4000-9000-000000000001")
    throw new Error("Combined checkout proof requires the exact disposable signed fixture.");
  const files=["combined-writer-patch.sql","carrier-component-return.sql","owner-component-views.sql",
    "carrier-visit.sql","combined-public-interfaces.sql","combined-public-receipt.sql"];
  const statements=files.map(file=>readFileSync(new URL(file,import.meta.url),"utf8")
    .replace(/^begin;$/gm,"").replace(/^commit;\s*$/gm,""));
  // ONLY this disposable signed fixture grants new scoped entrypoints and
  // switches the legacy owner readers to their compatible staged union.
  sql("begin;\n"+statements.join("\n")+`
    create or replace function public.owner_customer_deposit_returns(p_business_id uuid,p_customer_id uuid,p_offset integer default 0,p_open_only boolean default false)
    returns jsonb language sql stable security definer set search_path='' as $reader$
      select private.combined_owner_customer_deposit_returns(p_business_id,p_customer_id,p_offset,p_open_only);
    $reader$;
    create or replace function public.owner_customer_refunds_due(p_business_id uuid,p_customer_id uuid)
    returns jsonb language sql stable security definer set search_path='' as $reader$
      select private.combined_owner_customer_refunds_due(p_business_id,p_customer_id);
    $reader$;
    grant execute on function public.owner_combined_carry_deposit_checkout_available(uuid),
       public.owner_save_checkout_ordinary_with_bare_crates_and_deposit(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb,jsonb,bigint,integer,text,jsonb),
       public.owner_check_checkout_ordinary_with_bare_crates_and_deposit(uuid,uuid),
       public.record_customer_carrier_deposit_return(uuid,uuid,uuid,text,uuid,jsonb) to authenticated;
    notify pgrst,'reload schema';
    commit;`);
  const actor=(await ownerClient.auth.getUser()).data.user?.id;
  assert.match(actor,/^[0-9a-f-]{36}$/);
  const drink="a7300000-0000-4000-9000-000000000041";
  const carrier="a7300000-0000-4000-9000-00000000d975";
  const requiredBuyer="a7300000-0000-4000-9000-00000000d976";
  const optionalBuyer="a7300000-0000-4000-9000-00000000d977";
  const product=JSON.parse(sql(`select json_build_object('name',name,'crate',crate_type_id,'bottle',bottle_type,'price',bottle_price)
    from public.products where business_id='${depot}' and id='${drink}'`));
  assert.ok(product.price>0 && product.crate!==carrier);
  assert.match(product.bottle,/^[A-Za-z0-9 -]+$/);
  sql(`begin;
    select set_config('request.jwt.claim.sub','${actor}',true);
    update private.full_checkout_pilot set business_id='${depot}',enabled=true where singleton;
    update private.empties_settlement_checkout_pilot set enabled=true where business_id='${depot}';
    update private.business_crate_count_gate set enabled=true;
    update private.business_bottle_count_gate set enabled=true;
    alter table public.customers disable trigger legacy_scope_business_write;
    alter table public.stock disable trigger legacy_scope_business_write;
    alter table public.crate_types disable trigger legacy_scope_business_write;
    alter table public.empty_crate_stock disable trigger legacy_scope_business_write;
    insert into public.customers(id,business_id,name,phone,empties_deposit_required) values
     ('${requiredBuyer}','${depot}','Combined Required Buyer','08000009776',true),
     ('${optionalBuyer}','${depot}','Combined Optional Buyer','08000009777',false);
    insert into public.crate_types(id,business_id,name,empty_family,pocket_count,is_legacy)
     values ('${carrier}','${depot}','Combined NB 20','NB',20,false);
    insert into public.empty_crate_stock(business_id,crate_type_id,crate_type,quantity)
     values ('${depot}','${carrier}','Combined NB 20',5);
    update public.stock set total_bottles=32 where business_id='${depot}' and product_id='${drink}';
    alter table public.customers enable trigger legacy_scope_business_write;
    alter table public.stock enable trigger legacy_scope_business_write;
    alter table public.crate_types enable trigger legacy_scope_business_write;
    alter table public.empty_crate_stock enable trigger legacy_scope_business_write;
    update private.exact_checkout_gate set business_id='${depot}',price_version='exact-naira5-per-line-v5' where singleton;
    select private.save_owner_depot_deposit_terms('${depot}',
      (private.owner_depot_deposit_terms('${depot}')->>'revision')::bigint,500,
      coalesce((select jsonb_agg(jsonb_build_object('crateTypeId',x->'crateTypeId','completeAmount',x->'completeAmount','crateOnlyAmount',x->'crateOnlyAmount'))
       from jsonb_array_elements(private.owner_depot_deposit_terms('${depot}')->'crates') x),'[]'::jsonb)
        ||jsonb_build_array(jsonb_build_object('crateTypeId','${carrier}','completeAmount',12500,'crateOnlyAmount',2500)));
    commit;`);
  let capability;
  for(let i=0;i<20;i++){
    capability=await ownerClient.rpc("owner_combined_carry_deposit_checkout_available",{p_business_id:depot});
    if(!capability.error&&capability.data===true)break;
    await delay(250);
  }
  assert.ifError(capability?.error);assert.equal(capability?.data,true);
  const foreign=await foreignClient.rpc("owner_combined_carry_deposit_checkout_available",{p_business_id:depot});
  assert.ifError(foreign.error); assert.equal(foreign.data,false);
  const format=n=>"₦"+n.toLocaleString("en-NG");
  for(const [index,buyer,name,amount] of [[0,requiredBuyer,"Combined Required Buyer",6500],[1,optionalBuyer,"Combined Optional Buyer",7001]]){
    const phone=await signIn("rehearsal-owner-a@example.test");
    const route="/businesses/"+depot+"/sales";
    try{
      const stockBefore=Number(sql(`select total_bottles from public.stock where business_id='${depot}' and product_id='${drink}'`));
      assert.equal((await phone.goto(app+route)).status(),200);
      const form=phone.getByRole("region",{name:"Original depot checkout"});
      await form.getByRole("button",{name:new RegExp(name)}).click();
      await pickPrice(form,"Retail");
      await form.getByRole("list",{name:"Available drinks to choose"}).getByRole("button",{name:product.name}).click();
      await form.locator("#sale-bottles").fill("8");
      await form.getByRole("button",{name:"Add to sale",exact:true}).click();
      await form.getByRole("button",{name:"Next: Empty returns",exact:true}).click();
      await form.getByRole("button",{name:"Nothing returned",exact:true}).click();
      const carry=form.getByRole("region",{name:"Did the customer take a crate?",exact:true});
      await carry.getByLabel("Choose a crate type",{exact:true}).selectOption(carrier);
      await form.getByText("Crates the customer owes: 1.",{exact:true}).waitFor();
      await form.getByRole("button",{name:"Continue with deposit",exact:true}).click();
      await form.getByRole("group",{name:"How the customer paid"}).getByRole("button",{name:"Cash",exact:true}).click();
      await form.getByRole("button",{name:"Full",exact:true}).click();
      await form.getByRole("button",{name:/^Review · Collect /}).click();
      const agreement=form.getByRole("group",{name:"Deposit",exact:true});
      await agreement.waitFor();
      assert.equal(await agreement.getByRole("group",{name:"How to refund",exact:true}).count(),0);
      if(index===1){
        await agreement.getByRole("radio",{name:"Enter amount",exact:true}).check();
        await agreement.getByRole("textbox",{name:"Deposit amount",exact:true}).fill(String(amount));
      }
      const collected=form.getByRole("region",{name:"Collection breakdown",exact:true});
      await collected.getByLabel("How was the deposit paid?").selectOption("cash");
      await collected.getByRole("checkbox",{name:"I collected the "+format(amount)+" deposit",exact:true}).check();
      await form.getByRole("button",{name:"Continue to save",exact:true}).click();
      let dropped=false;
      const match=url=>url.pathname===route;
      const lost=async intercepted=>{
        const req=intercepted.request();
        if(dropped||req.method()!=="POST"||!req.headers()["next-action"])return intercepted.continue();
        dropped=true;assert.equal((await intercepted.fetch()).status(),200);await intercepted.abort();
      };
      await phone.route(match,lost);
      try{
        const failure=phone.waitForEvent("requestfailed",{predicate:req=>new URL(req.url()).pathname===route&&req.method()==="POST"&&Boolean(req.headers()["next-action"])});
        await form.getByRole("button",{name:"Confirm & save sale",exact:true}).click();await failure;
      }finally{await phone.unroute(match,lost);}
      await form.getByRole("region",{name:"Check interrupted sale",exact:true}).getByRole("button",{name:"Check Sale",exact:true}).click();
      await form.getByRole("heading",{name:"Sale already recorded",exact:true}).waitFor();
      await form.getByRole("link",{name:"View original receipt",exact:true}).click();
      await phone.getByRole("region",{name:"Saved extra empty crates",exact:true}).getByText("1 × NB · 20 pockets",{exact:true}).waitFor();
      const saved=JSON.parse(sql(`select json_build_object('sale',s.id,'request',s.request_id,'token',s.verification_token,
        'amount',l.amount,'agreement',l.agreement,'optional',l.optional_checkout,'components',l.components)
       from public.sales s join private.sale_deposit_liabilities l on l.business_id=s.business_id and l.sale_id=s.id
       where s.business_id='${depot}' and s.customer_id='${buyer}'`));
      assert.equal(saved.amount,amount);assert.equal(saved.optional,index===1);
      assert.equal(Number(sql(`select total_bottles from public.stock where business_id='${depot}' and product_id='${drink}'`)),stockBefore-8);
      assert.equal(Number(sql(`select quantity from public.empty_crate_stock where business_id='${depot}' and crate_type_id='${carrier}'`)),4);
      const exactCarrier=saved.components.find(x=>x.origin==="carry-crate");
      assert.equal(exactCarrier.crateTypeId,carrier); assert.equal(exactCarrier.productId,undefined);
      assert.equal(exactCarrier.customAmount??exactCarrier.unitAmount, index===1?2693:2500);
      const due=index===1?2693:2500;
      const check=await ownerClient.rpc("owner_check_checkout_ordinary_with_bare_crates_and_deposit",
        {p_business_id:depot,p_request_id:saved.request});
      assert.ifError(check.error);assert.equal(check.data.saleId,saved.sale);
      const outside=await foreignClient.rpc("owner_check_checkout_ordinary_with_bare_crates_and_deposit",
        {p_business_id:depot,p_request_id:saved.request});
      assert.ifError(outside.error);assert.equal(outside.data.status,"unknown");
      const publicContext=await phone.context().browser().newContext({viewport:{width:393,height:852},isMobile:true,hasTouch:true});
      try{
        const receipt=await publicContext.newPage();
        assert.equal((await receipt.goto(app+"/verify/"+saved.token)).status(),200);
        await receipt.getByText("Empties covered",{exact:true}).click();
        await receipt.getByText("Carry crate · NB · 20 pockets",{exact:false}).waitFor();
      }finally{await publicContext.close();}
      assert.equal((await phone.goto(app+"/businesses/"+depot+"/customers/"+buyer+"/returns")).status(),200);
      await phone.getByLabel("Empty crates").fill("1");
      await phone.getByRole("button",{name:"Review return",exact:true}).click();
      await phone.getByText("Refund after saving: "+format(due),{exact:false}).waitFor();
      await phone.getByRole("button",{name:"Record return",exact:true}).click();
      await phone.getByRole("heading",{name:"Return recorded",exact:true}).waitFor();
      assert.equal(Number(sql(`select quantity from public.empty_crate_stock where business_id='${depot}' and crate_type_id='${carrier}'`)),5);
      const refunds=await ownerClient.rpc("owner_customer_refunds_due",{p_business_id:depot,p_customer_id:buyer});
      assert.ifError(refunds.error);assert.equal(refunds.data.filter(x=>x.amount===due).length,1);
      const refund=refunds.data.find(x=>x.amount===due).refundKey;
      assert.match(refund,/^[0-9a-f-]{36}$/);
      await phone.getByText("Refund due: "+format(due)+". Not paid yet.",{exact:true}).waitFor();
      if(index===1){
        await phone.getByRole("button",{name:"Pay later",exact:true}).click();
        await phone.getByRole("region",{name:"Refunds",exact:true}).waitFor();
        assert.equal(Number(sql(`select count(*) from private.deposit_refund_payout_receipts where business_id='${depot}' and credit_request_id='${refund}'`)),0);
        assert.equal(Number(sql(`select quantity from public.empty_crate_stock where business_id='${depot}' and crate_type_id='${carrier}'`)),5);
      }else await phone.getByRole("button",{name:"Pay refund",exact:true}).click();
      const panel=phone.getByRole("region",{name:"Refunds",exact:true});
      await panel.getByRole("button").filter({hasText:format(due)}).click();
      const dialog=phone.getByRole("dialog",{name:"Record refund",exact:true});
      await dialog.getByText("Refund due",{exact:true}).waitFor();
      await dialog.getByText(format(due),{exact:true}).waitFor();
      await dialog.getByText("Cash",{exact:true}).click();
      assert.equal(await dialog.getByRole("radio",{name:"Cash",exact:true}).isChecked(),true);
      await dialog.getByRole("button",{name:"Mark as paid",exact:true}).click();
      await phone.getByRole("dialog").getByText("Refund paid",{exact:true}).waitFor();
      await phone.getByRole("dialog").getByRole("button",{name:"Done",exact:true}).click();
      await phone.reload();
      assert.equal(await phone.getByRole("region",{name:"Refunds",exact:true}).count(),0);
      await phone.getByText("Return history",{exact:true}).click();
      await phone.getByText("Refund paid: "+format(due),{exact:true}).waitFor();
      const remaining=await ownerClient.rpc("owner_customer_refunds_due",{p_business_id:depot,p_customer_id:buyer});
      assert.ifError(remaining.error);assert.equal(remaining.data.length,0);
      assert.equal(Number(sql(`select count(*) from private.deposit_refund_payout_receipts where business_id='${depot}' and credit_request_id='${refund}'`)),1);
      assert.equal(Number(sql(`select quantity from public.empty_crate_stock where business_id='${depot}' and crate_type_id='${carrier}'`)),5);
      assert.equal(Number(sql(`select total_bottles from public.stock where business_id='${depot}' and product_id='${drink}'`)),stockBefore-8);
      assert.equal(Number(sql(`select quantity from public.bottle_obligations where business_id='${depot}' and customer_id='${buyer}' and bottle_type='${product.bottle}'`)),8);
      assert.equal(Number(sql(`select count(*) from public.sales where business_id='${depot}' and customer_id='${buyer}'`)),1);
    }finally{await phone.context().close();}
  }
  console.log("PASS: signed combined required-standard and optional-custom phone checkout, lost-response recovery, public receipt, exact carrier return and refund.");
}
