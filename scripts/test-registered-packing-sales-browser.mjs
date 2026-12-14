import assert from "node:assert/strict";

// Called only at the end of the disposable signed-in checkout run.
export async function verifyRegisteredPackingSales({app,sql,signIn,depot,route,interrupted}) {
  assert.equal(app,"http://127.0.0.1:3000");
  assert.equal(depot,"a7300000-0000-4000-9000-000000000001");
  const crateType=interrupted.draft.packing.selected[0].crateTypeId;
  const paidCustomer=interrupted.draft.customerId;
  const product=interrupted.draft.lines[0].productId;
  for (const id of [crateType,paidCustomer,product]) assert.match(id,/^[0-9a-f-]{36}$/);
  const label=sql(`select name from public.crate_types where business_id='${depot}' and id='${crateType}'`);
  const paidName=sql(`select name from public.customers where business_id='${depot}' and id='${paidCustomer}' and empties_deposit_required`);
  assert.ok(label && paidName);
  const gate=sql(`select enabled from private.packing_checkout_gate where business_id='${depot}'`);
  const pilot=sql("select enabled from private.full_checkout_pilot where singleton");
  assert.match(gate,/^[tf]$/);
  assert.match(pilot,/^[tf]$/);
  const counts=()=>sql(`select
    (select count(*) from public.sales where business_id='${depot}')||'|'||
    (select total_bottles from public.stock where business_id='${depot}' and product_id='${product}')||'|'||
    (select quantity from private.packing_bare_crate_stock where business_id='${depot}' and crate_type_id='${crateType}')||'|'||
    (select count(*) from private.packing_deposit_receipts where business_id='${depot}')`).split("|").map(Number);
  const updateIssueGate=enabled=>sql(`update private.packing_checkout_gate set enabled=${enabled} where business_id='${depot}'`);
  const owner=()=>signIn("rehearsal-owner-a@example.test");
  async function pick(phone,name) {
    assert.equal((await phone.goto(app+route)).status(),200);
    assert.equal(new URL(phone.url()).search,"");
    const form=phone.getByRole("region",{name:"Original depot checkout",exact:true});
    // Customer cards include balances in their button name. Target the actual name text.
    await form.getByText(name,{exact:true}).click();
    await form.getByRole("list",{name:"Available drinks to choose"}).getByRole("button",{name:/Goldberg/}).click();
    await form.getByRole("button",{name:"Add one wholesale bottle",exact:true}).click();
    await form.getByRole("button",{name:"Add to sale",exact:true}).click();
    await form.getByRole("button",{name:"Next: Empty returns"}).click();
    await form.getByRole("group",{name:"Empties returned",exact:true}).waitFor();
    return form;
  }
  try {
    sql(`update private.full_checkout_pilot set enabled=true where singleton;
      update private.packing_bare_crate_stock set quantity=2 where business_id='${depot}' and crate_type_id='${crateType}'`);
    updateIssueGate(false);
    const blocked=await owner();
    try {
      const before=counts();
      const form=await pick(blocked,/No Opening Balance/);
      assert.equal(await form.getByRole("button",{name:"Taking a crate?",exact:true}).count(),0);
      assert.deepEqual(counts(),before);
      console.log("PASS: normal signed mobile hides carry crates when the DB issuance gate is paused.");
    } finally { await blocked.context().close(); }
    updateIssueGate(true);

    for(const paid of [false,true]) {
      const before=counts();
      const phone=await owner();
      try {
        const form=await pick(phone,paid?paidName:/No Opening Balance/);
        await form.getByRole("button",{name:"Taking a crate?",exact:true}).click();
        await form.getByRole("button",{name:"Add one "+label,exact:true}).click();
        await form.getByRole("button",{name:"Taking 1 crate",exact:true}).waitFor();
        await form.getByRole("group",{name:"Empties returned",exact:true}).getByRole("button",{name:"All returned",exact:true}).click();
        await form.getByRole("group",{name:"How the customer paid"}).getByRole("button",{name:"Cash",exact:true}).click();
        await form.getByRole("button",{name:"Full",exact:true}).click();
        await form.getByRole("button",{name:"Review · Collect ₦110",exact:true}).click();
        await form.getByText("Carry crates: 1",{exact:true}).waitFor();
        if(paid) {
          const panel=form.getByRole("region",{name:"Carry-crate deposit",exact:true});
          await panel.getByRole("button",{name:"Check crate deposit",exact:true}).click();
          await panel.getByRole("combobox",{name:"How was the crate deposit paid?",exact:true}).selectOption("transfer");
          assert.equal(await form.getByRole("button",{name:"Continue to save",exact:true}).isEnabled(),false);
          await panel.getByRole("checkbox",{name:/I collected the .* crate deposit/}).check();
        }
        await form.getByRole("button",{name:"Continue to save",exact:true}).click();
        await form.getByRole("button",{name:"Confirm & save sale",exact:true}).click();
        await phone.getByRole("heading",{name:"Sale recorded",exact:true}).waitFor();
        const receipt=phone.getByRole("link",{name:"View receipt",exact:true});
        const receiptUrl=new URL(await receipt.getAttribute("href"),app);
        assert.equal(receiptUrl.search,"");
        const saleId=receiptUrl.pathname.split("/").at(-2);
        assert.match(saleId,/^[0-9a-f-]{36}$/);
        await receipt.click();
        const carry=phone.getByRole("region",{name:"Carry crates",exact:true});
        await carry.getByText(label,{exact:true}).waitFor();
        if(paid) await carry.getByText(/₦1000.*Bank transfer/).waitFor();
        else assert.equal(await carry.getByText(/Bank transfer/).count(),0);
        assert.deepEqual(counts(),[before[0]+1,before[1]-1,before[2]-1,before[3]+Number(paid)]);
        assert.equal(sql(`select count(*) from private.packing_crate_loans
          where business_id='${depot}' and sale_id='${saleId}' and crate_type_id='${crateType}'
            and issued=1 and returned=0 and deposit_per_crate=${paid?1000:0}`),"1");
        await phone.reload();
        await phone.getByRole("region",{name:"Carry crates",exact:true}).waitFor();
        assert.deepEqual(counts(),[before[0]+1,before[1]-1,before[2]-1,before[3]+Number(paid)]);
        console.log("PASS: normal signed mobile checkout and receipt agree for the "+(paid?"paid deposit":"no-deposit")+" carry-crate sale.");
      } finally { await phone.context().close(); }
    }
    // The registered owner can lend a crate without requiring a deposit,
    // even when the drinks themselves were paid using two methods.
    sql(`update private.packing_bare_crate_stock set quantity=1 where business_id='${depot}' and crate_type_id='${crateType}'`);
    {
      const before=counts();
      const ordinaryReceipts=()=>Number(sql(`select count(*) from private.sale_deposit_liabilities where business_id='${depot}'`));
      const beforeOrdinary=ordinaryReceipts();
      const phone=await owner();
      try {
        const form=await pick(phone,/No Opening Balance/);
        await form.getByRole("button",{name:"Taking a crate?",exact:true}).click();
        await form.getByRole("button",{name:"Add one "+label,exact:true}).click();
        await form.getByRole("group",{name:"Empties returned",exact:true}).getByRole("button",{name:"All returned",exact:true}).click();
        await form.getByRole("button",{name:"Multiple methods",exact:true}).click();
        const methods=form.getByRole("group",{name:"Select methods received"});
        for(const [method,amount] of [["Cash","50"],["Transfer","60"]]) {
          const choice=methods.getByRole("button",{name:method,exact:true});
          if(await choice.getAttribute("aria-pressed")!=="true") await choice.click();
          await form.getByLabel(method+" received (₦)",{exact:true}).fill(amount);
        }
        await form.getByRole("button",{name:"Review · Collect ₦110",exact:true}).click();
        assert.equal(await form.getByRole("region",{name:"Carry-crate deposit",exact:true}).count(),0);
        await form.getByRole("button",{name:"Continue to save",exact:true}).click();
        await form.getByRole("status",{name:"Confirm saving sale",exact:true}).getByText("Collect ₦110",{exact:false}).waitFor();
        let dropped=false;
        const path=url=>url.pathname===route;
        await phone.route(path,async intercepted=>{
          const req=intercepted.request();
          if(dropped||req.method()!=="POST"||!req.headers()["next-action"]) return intercepted.continue();
          dropped=true;
          assert.equal((await intercepted.fetch()).status(),200);
          await intercepted.abort();
        });
        const failed=phone.waitForEvent("requestfailed",{predicate:req=>new URL(req.url()).pathname===route&&req.method()==="POST"&&Boolean(req.headers()["next-action"])});
        await form.getByRole("button",{name:"Confirm & save sale",exact:true}).click();
        await failed;
        await form.getByRole("button",{name:"Check Sale",exact:true}).waitFor();
        assert.equal(dropped,true);
        await phone.unroute(path);
        assert.deepEqual(counts(),[before[0]+1,before[1]-1,before[2]-1,before[3]]);
        assert.equal(ordinaryReceipts(),beforeOrdinary);
        sql("update private.full_checkout_pilot set enabled=false where singleton");
        updateIssueGate(false);
        assert.equal((await phone.reload()).status(),200);
        const paused=phone.getByRole("region",{name:"Paused original checkout",exact:true});
        await paused.getByRole("button",{name:"Check Sale",exact:true}).click();
        await paused.getByText("Sale already recorded. No second sale was recorded.",{exact:true}).waitFor();
        const receipt=paused.getByRole("link",{name:"View original receipt",exact:true});
        const saleId=new URL(await receipt.getAttribute("href"),app).pathname.split("/").at(-2);
        assert.match(saleId,/^[0-9a-f-]{36}$/);
        const legs=JSON.parse(sql(`select jsonb_agg(jsonb_build_object('method',method,'amount',sale_amount) order by method)
          from public.sale_tender_legs where sale_id='${saleId}' and sale_amount>0`));
        assert.deepEqual(legs,[{method:"cash",amount:50},{method:"transfer",amount:60}]);
        await receipt.click();
        await phone.getByRole("region",{name:"Carry crates",exact:true}).getByText("No crate deposit collected.",{exact:true}).waitFor();
        const tenderReceipt=phone.getByRole("region",{name:"Verified payment methods",exact:true});
        await tenderReceipt.getByText("₦50",{exact:true}).waitFor();
        await tenderReceipt.getByText("₦60",{exact:true}).waitFor();
        assert.deepEqual(counts(),[before[0]+1,before[1]-1,before[2]-1,before[3]]);
        assert.equal(ordinaryReceipts(),beforeOrdinary);
        console.log("PASS: registered no-fee packing recovers both split drink tenders and issues exactly one crate without either deposit.");
      } finally {
        await phone.context().close();
        sql("update private.full_checkout_pilot set enabled=true where singleton");
        updateIssueGate(true);
      }
    }
    if(process.env.DEPOTFLOW_PACKING_COMBINED_DEPOSITS_DEPOT===depot) {
      const ownerId=sql(`select user_id from private.business_memberships where business_id='${depot}' and member_kind='owner' and status='active'`);
      assert.match(ownerId,/^[0-9a-f-]{36}$/);
      const ordinaryReceipts=()=>Number(sql(`select count(*) from private.sale_deposit_liabilities where business_id='${depot}'`));
      const changeDeposits=(ordinary,crate)=>sql(`begin;
        select set_config('request.jwt.claim.sub','${ownerId}',true);
        select private.save_owner_depot_deposit_terms('${depot}',
          (private.owner_depot_deposit_terms('${depot}')->>'revision')::bigint,${ordinary},
          jsonb_build_array(jsonb_build_object('crateTypeId','${crateType}','completeAmount',3000,'crateOnlyAmount',${crate})));
        commit;`);
      for(const scenario of ["cash","split","stale-ordinary","stale-carry"]) {
        const splitDrinks=scenario==="split";
        const staleTerms=scenario.startsWith("stale-");
        sql(`update private.packing_bare_crate_stock set quantity=1 where business_id='${depot}' and crate_type_id='${crateType}'`);
        const before=counts();
        const ordinary=Number(sql(`select bottle_amount from private.depot_deposit_term_revisions where business_id='${depot}' order by revision desc limit 1`));
        assert.ok(Number.isInteger(ordinary)&&ordinary>0);
        const money=n=>"₦"+n.toLocaleString("en-NG");
        const phone=await owner();
        const path=url=>url.pathname===route;
        try {
          const form=await pick(phone,paidName);
          await form.getByRole("button",{name:"Taking a crate?",exact:true}).click();
          await form.getByRole("button",{name:"Add one "+label,exact:true}).click();
          const empties=form.getByRole("group",{name:"Empties returned",exact:true});
          await empties.getByRole("button",{name:"Nothing returned",exact:true}).click();
          await form.getByRole("button",{name:"Next: Enter payment",exact:true}).click();
          if(splitDrinks) {
            await form.getByRole("button",{name:"Multiple methods",exact:true}).click();
            const methods=form.getByRole("group",{name:"Select methods received"});
            for(const [method,amount] of [["Cash","50"],["Transfer","60"]]) {
              const choice=methods.getByRole("button",{name:method,exact:true});
              if(await choice.getAttribute("aria-pressed")!=="true") await choice.click();
              await form.getByLabel(method+" received (₦)",{exact:true}).fill(amount);
            }
          } else {
            await form.getByRole("group",{name:"How the customer paid"}).getByRole("button",{name:"Cash",exact:true}).click();
            await form.getByRole("button",{name:"Full",exact:true}).click();
          }
          await form.getByRole("button",{name:"Review · Collect "+money(110+ordinary),exact:true}).click();
          const collection=form.getByRole("region",{name:"Collection breakdown",exact:true});
          await collection.getByLabel("How was the deposit paid?").selectOption("pos");
          const collected=collection.getByRole("checkbox",{name:"I collected the "+money(ordinary)+" deposit",exact:true});
          await collected.check();
          const crate=form.getByRole("region",{name:"Carry-crate deposit",exact:true});
          await crate.getByRole("button",{name:"Check crate deposit",exact:true}).click();
          await crate.getByRole("combobox",{name:"How was the crate deposit paid?",exact:true}).selectOption("transfer");
          const continueSave=form.getByRole("button",{name:"Continue to save",exact:true});
          assert.equal(await continueSave.isEnabled(),false);
          await crate.getByRole("checkbox",{name:"I collected the ₦1,000 crate deposit",exact:true}).check();
          await continueSave.click();
          await form.getByRole("status",{name:"Confirm saving sale",exact:true}).getByText("Collect "+money(1110+ordinary),{exact:false}).waitFor();
          if(staleTerms) {
            const beforeOrdinary=ordinaryReceipts();
            const beforeRevision=Number(sql(`select max(revision) from private.depot_deposit_term_revisions where business_id='${depot}'`));
            changeDeposits(ordinary+Number(scenario==="stale-ordinary")*10,1000+Number(scenario==="stale-carry")*10);
            try {
              assert.equal(Number(sql(`select max(revision) from private.depot_deposit_term_revisions where business_id='${depot}'`)),beforeRevision+1);
              await form.getByRole("button",{name:"Confirm & save sale",exact:true}).click();
              await form.getByText(/The deposit changed.*Review what to collect|The deposit changed.*review what to collect/).waitFor();
              await form.getByRole("button",{name:"Check Sale",exact:true}).waitFor();
              assert.equal(await phone.getByRole("heading",{name:"Sale recorded",exact:true}).count(),0);
              assert.deepEqual(counts(),before);
              assert.equal(ordinaryReceipts(),beforeOrdinary);
              console.log("PASS: signed mobile refuses "+scenario+" deposit terms without recording a sale, stock movement or either deposit.");
            } finally { changeDeposits(ordinary,1000); }
            continue;
          }
          let dropped=false;
          await phone.route(path,async intercepted=>{
            const req=intercepted.request();
            if(dropped||req.method()!=="POST"||!req.headers()["next-action"]) return intercepted.continue();
            dropped=true;
            assert.equal((await intercepted.fetch()).status(),200);
            await intercepted.abort();
          });
          const failed=phone.waitForEvent("requestfailed",{predicate:req=>new URL(req.url()).pathname===route&&req.method()==="POST"&&Boolean(req.headers()["next-action"])});
          await form.getByRole("button",{name:"Confirm & save sale",exact:true}).click();
          await failed;
          await form.getByRole("button",{name:"Check Sale",exact:true}).waitFor();
          assert.equal(dropped,true);
          await phone.unroute(path);
          const key="depotflow:depot-sale-drafts:v1:"+ownerId+":"+depot;
          const original=await phone.evaluate(key=>JSON.parse(localStorage.getItem(key)||"null")?.active,key);
          assert.ok(original?.saveUncertain);
          assert.match(original.id,/^[0-9a-f-]{36}$/);
          assert.deepEqual(original.draft.packing.ordinaryDeposit,{amount:ordinary,revision:original.draft.packing.deposit.revision,method:"pos"});
          assert.deepEqual(counts(),[before[0]+1,before[1]-1,before[2]-1,before[3]+1]);
          sql("update private.full_checkout_pilot set enabled=false where singleton");
          updateIssueGate(false);
          assert.equal((await phone.reload()).status(),200);
          const paused=phone.getByRole("region",{name:"Paused original checkout",exact:true});
          await paused.getByRole("button",{name:"Check Sale",exact:true}).click();
          await paused.getByText("Sale already recorded. No second sale was recorded.",{exact:true}).waitFor();
          const saleId=new URL(await paused.getByRole("link",{name:"View original receipt",exact:true}).getAttribute("href"),app).pathname.split("/").at(-2);
          assert.match(saleId,/^[0-9a-f-]{36}$/);
          const receipts=JSON.parse(sql(`select jsonb_build_object('ordinary',l.amount,'ordinaryMethod',l.payment_method,
            'packing',p.amount,'packingMethod',p.method,'drinks',s.paid_amount,'request',s.request_id)
            from public.sales s join private.sale_deposit_liabilities l on (l.business_id,l.sale_id)=(s.business_id,s.id)
            join private.packing_deposit_receipts p on (p.business_id,p.sale_id)=(s.business_id,s.id)
            where s.business_id='${depot}' and s.id='${saleId}'`));
          assert.deepEqual(receipts,{ordinary,ordinaryMethod:"pos",packing:1000,packingMethod:"transfer",drinks:110,request:original.id});
          assert.deepEqual(counts(),[before[0]+1,before[1]-1,before[2]-1,before[3]+1]);
          if(splitDrinks) {
            await paused.getByRole("link",{name:"View original receipt",exact:true}).click();
            const methods=phone.getByRole("region",{name:"Verified payment methods",exact:true});
            await methods.getByText("Cash",{exact:true}).waitFor();
            await methods.getByText("Bank transfer",{exact:true}).waitFor();
            await methods.getByText("₦50",{exact:true}).waitFor();
            await methods.getByText("₦60",{exact:true}).waitFor();
            assert.equal(await methods.getByText("₦1000",{exact:true}).count(),0);
            assert.deepEqual(counts(),[before[0]+1,before[1]-1,before[2]-1,before[3]+1]);
            console.log("PASS: signed mobile recovers the split drink receipts separately from both deposits.");
          } else {
            console.log("PASS: signed mobile checkout saves both independently confirmed deposits, then recovers one sale and both original receipts after a lost reply and pause.");
          }
        } finally {
          await phone.context().close();
          sql("update private.full_checkout_pilot set enabled=true where singleton");
          updateIssueGate(true);
        }
      }
    }
    console.log("PASS: normal signed mobile Sales issues one bare crate with or without a deposit; the DB-only pause hides the optional control and receipts never reissue it.");
  } finally {
    updateIssueGate(gate==="t");
    sql("update private.full_checkout_pilot set enabled="+(pilot==="t")+" where singleton");
  }
}

