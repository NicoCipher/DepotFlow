import assert from "node:assert/strict";

export async function checkSignedPosPairs({env,sql,app,second,phone,form,drink,customer,pickPrice}) {
  if (env.GITHUB_ACTIONS !== "true" ||
      env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY !== "I_VERIFY_DISPOSABLE_LOOPBACK_ONLY" ||
      env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE !== "I_VERIFY_SYNTHETIC_WRITES_ONLY" ||
      env.DB_URL !== "postgresql://postgres:postgres@127.0.0.1:54322/postgres" ||
      app !== "http://127.0.0.1:3000" ||
      second !== "a7300000-0000-4000-9000-000000000002" ||
      drink !== "a7300000-0000-4000-9000-00000000d912" ||
      customer !== "a7300000-0000-4000-9000-00000000d913") {
    throw new Error("POS pairs case requires the exact disposable loopback fixture.");
  }
  const checkout = "/businesses/" + second + "/sales";
  const caseMatrix = [
    [["POS","pos","POS",2500],["Cash","cash","Cash",3500]],
    [["Transfer","transfer","Bank transfer",3600],["POS","pos","POS",2400]],
    [["Cash","cash","Cash",3000],["POS","pos","POS",1000],["Transfer","transfer","Bank transfer",1750]],
  ];
  const saleCount = () => Number(sql(`select count(*) from public.sales where business_id='${second}'`));
  const assertReceipt = async (page, legs) => {
    const summary = page.getByRole("region",{name:"Verified payment methods",exact:true});
    await summary.waitFor();
    assert.equal(await summary.locator("dt").count(), legs.length);
    for (const [,,label,amount] of legs) {
      assert.equal(await summary.getByText(label,{exact:true})
        .locator("xpath=following-sibling::dd[1]").innerText(), "₦"+amount);
    }
  };
  const balance = () => Number(sql(`select coalesce((select amount from public.money_owed
    where business_id='${second}' and customer_id='${customer}'),0)`));
  const assertPartialAccount = async (page, paid, unpaid, before) => {
    const account = page.getByRole("region",{name:"Customer account at this sale",exact:true});
    await account.waitFor();
    for (const [label,value] of [
      ["Previous balance (B/D)","₦"+before],
      ["This sale","₦6000"],
      ["Payment received","−₦"+paid],
    ]) {
      assert.equal(await account.getByText(label,{exact:true})
        .locator("xpath=following-sibling::dd[1]").innerText(),value);
    }
    assert.equal(await account.getByText("Balance after this sale (C/D)",{exact:true})
      .locator("xpath=following-sibling::strong[1]").innerText(),"₦"+(before+unpaid));
  };
  for (const legs of caseMatrix) {
    const paid = legs.reduce((sum,[,,,amount]) => sum+amount,0);
    const unpaid = 6000-paid;
    const balanceBefore = balance();
    assert.equal(sql(`select total_bottles from public.stock where business_id='${second}' and product_id='${drink}'`),"0");
    sql(`begin;
      alter table public.stock disable trigger legacy_scope_business_write;
      update public.stock set total_bottles=12 where business_id='${second}' and product_id='${drink}' and total_bottles=0;
      alter table public.stock enable trigger legacy_scope_business_write;
    commit;`);
    const before = saleCount();
    await phone.goto(app+checkout);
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
    const choices = form.getByRole("group",{name:"Select methods received"});
    for (const label of ["Cash","Transfer","POS"]) {
      const button = choices.getByRole("button",{name:label,exact:true});
      if (!legs.some(([ui]) => ui === label) && await button.getAttribute("aria-pressed") === "true") {
        await button.click();
        const confirm=form.getByRole("group",{name:"Confirm removing payment method",exact:true});
        if (await confirm.isVisible()) await confirm.getByRole("button",{name:"Remove method",exact:true}).click();
        assert.equal(await button.getAttribute("aria-pressed"),"false");
      }
    }
    for (const [label,,,amount] of legs) {
      const button = choices.getByRole("button",{name:label,exact:true});
      if (await button.getAttribute("aria-pressed") !== "true") await button.click();
      await form.getByLabel(label+" received (₦)",{exact:true}).fill(String(amount));
    }
    await form.getByRole("button",{name:/^Review · Collect /}).click();
    await form.getByRole("button",{name:"Continue to save",exact:true}).click();
    const sameRoute = url => url.pathname === checkout;
    const saveRequest = req => req.method() === "POST" && Boolean(req.headers()["next-action"]);
    let dropped = false;
    const lost = async intercepted => {
      if (dropped || !saveRequest(intercepted.request())) return intercepted.continue();
      dropped = true;
      assert.equal((await intercepted.fetch()).status(), 200);
      await intercepted.abort();
    };
    await phone.route(sameRoute,lost);
    try {
      const failure=phone.waitForEvent("requestfailed",{predicate:req=>sameRoute(new URL(req.url()))&&saveRequest(req)});
      await form.getByRole("button",{name:"Confirm & save sale",exact:true}).click();
      await failure;
    } finally { await phone.unroute(sameRoute,lost); }
    assert.equal(saleCount(),before+1);
    await form.getByRole("region",{name:"Check interrupted sale",exact:true})
      .getByRole("button",{name:"Check Sale",exact:true}).click();
    await form.getByRole("heading",{name:"Sale already recorded",exact:true}).waitFor();
    const link = form.getByRole("link",{name:"View original receipt",exact:true});
    const recorded = JSON.parse(sql(`select row_to_json(s) from (select id,verification_token,total_amount,paid_amount
      from public.sales where business_id='${second}' and customer_id='${customer}' order by created_at desc,id desc limit 1) s`));
    assert.match(recorded.id,/^[0-9a-f-]{36}$/);
    assert.match(recorded.verification_token,/^[a-zA-Z0-9_-]+$/);
    assert.deepEqual([Number(recorded.total_amount),Number(recorded.paid_amount)],[6000,paid]);
    assert.equal(balance(),balanceBefore+unpaid);
    assert.equal(await link.getAttribute("href"),checkout+"/"+recorded.id+"/receipt");
    const expectedRows=legs.map(([,method,,amount])=>[method,amount,0]).sort(([a],[b])=>a.localeCompare(b));
    const storedRows=JSON.parse(sql(`select json_agg(json_build_array(method,sale_amount,old_debt_amount) order by method)
      from public.sale_tender_legs where sale_id='${recorded.id}'`));
    assert.deepEqual(storedRows,expectedRows);
    await link.click();
    await assertReceipt(phone,legs);
    if (unpaid>0) await assertPartialAccount(phone,paid,unpaid,balanceBefore);
    await phone.evaluate(()=>{
      window.posPairPng=[];
      const original=CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText=function(value,x,y,...rest) {
        window.posPairPng.push({value,y});
        return original.call(this,value,x,y,...rest);
      };
    });
    const png=phone.waitForEvent("download");
    await phone.getByRole("button",{name:"Save PNG",exact:true}).click();
    assert.match((await png).suggestedFilename(),/\.png$/);
    const drawing=await phone.evaluate(()=>window.posPairPng);
    for (const [,,label,amount] of legs) {
      assert.ok(drawing.some(l=>l.value===label&&drawing.some(a=>a.y===l.y&&a.value==="₦"+amount)));
    }
    if (unpaid>0) {
      for (const [label,value] of [["This sale","₦6000"],["Payment received","−₦"+paid]]) {
        assert.ok(drawing.some(l=>l.value===label&&drawing.some(a=>a.y===l.y&&a.value===value)));
      }
      assert.ok(drawing.some(l=>l.value==="Balance after this sale (C/D)"
        &&drawing.some(a=>a.y===l.y+95&&a.value==="₦"+(balanceBefore+unpaid))));
    }
    const otherContext=await phone.context().browser().newContext();
    try {
      const customerReceipt=await otherContext.newPage();
      assert.equal((await customerReceipt.goto(app+"/verify/"+recorded.verification_token)).status(),200);
      await assertReceipt(customerReceipt,legs);
      if (unpaid>0) await assertPartialAccount(customerReceipt,paid,unpaid,balanceBefore);
    } finally { await otherContext.close(); }
    assert.equal(saleCount(),before+1);
    assert.equal(balance(),balanceBefore+unpaid);
    assert.equal(sql(`select total_bottles from public.stock where business_id='${second}' and product_id='${drink}'`),"0");
  }
  console.log("PASS: Cash+POS, Transfer+POS and three-method partial payment (₦250 unpaid) agree in ledger, recovered owner receipt, public receipt, and PNG.");
}
