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
    console.log("PASS: normal signed mobile Sales issues one bare crate with or without a deposit; the DB-only pause hides the optional control and receipts never reissue it.");
  } finally {
    updateIssueGate(gate==="t");
    sql("update private.full_checkout_pilot set enabled="+(pilot==="t")+" where singleton");
  }
}
