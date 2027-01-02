import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

export async function checkMixedPreviousBalancePhone({env,sql,app,depot,ownerClient,foreignClient,signIn,pickPrice,captureProof}) {
  if(env.GITHUB_ACTIONS!=="true" || env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY!=="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY" ||
    env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE!=="I_VERIFY_SYNTHETIC_WRITES_ONLY" ||
    env.DEPOTFLOW_TEST_EMPTIES_CHOICES!=="synthetic-only" || env.DEPOTFLOW_EXACT_CHECKOUT_E2E!=="true" ||
    env.DB_URL!=="postgresql://postgres:postgres@127.0.0.1:54322/postgres" || app!=="http://127.0.0.1:3000" ||
    depot!=="a7300000-0000-4000-9000-000000000001") throw new Error("Mixed previous-balance proof requires the exact disposable signed fixture.");
  const migration=readFileSync(new URL("../../docs/release-evidence/candidate-tenant-mixed-previous-balance-exact.sql",import.meta.url),"utf8");
  sql(migration+"\nnotify pgrst,'reload schema';");
  const owner=(await ownerClient.auth.getUser()).data.user?.id;
  assert.match(owner,/^[0-9a-f-]{36}$/);
  const buyer="a7300000-0000-4000-9000-00000000d981";
  const name="Mixed Previous Balance Buyer";
  const drink="a7300000-0000-4000-9000-000000000041";
  // Earlier rounding rehearsals intentionally reduce this synthetic drink to
  // ₦2,050. Give this independent payment scenario its own exact fixture price.
  const fixturePrice=6000;
  const product=JSON.parse(sql(`select json_build_object('name',name,'units',bottles_per_crate) from public.products where business_id='${depot}' and id='${drink}'`));
  assert.ok(Number.isInteger(product.units)&&product.units>0&&fixturePrice%product.units===0);
  sql(`begin;
    select set_config('request.jwt.claim.sub','${owner}',true);
    update private.full_checkout_pilot set business_id='${depot}',enabled=true where singleton;
    update private.exact_checkout_gate set business_id='${depot}',price_version='exact-naira5-per-line-v5' where singleton;
    alter table public.customers disable trigger legacy_scope_business_write;
    insert into public.customers(id,business_id,name,phone,empties_deposit_required) values('${buyer}','${depot}','${name}','08000009810',false);
    alter table public.customers enable trigger legacy_scope_business_write;
    alter table public.products disable trigger legacy_scope_business_write;
    alter table public.products disable trigger record_product_selling_price;
    update public.products set full_crate_price=${fixturePrice},bottle_price=${fixturePrice/product.units}
      where business_id='${depot}' and id='${drink}';
    alter table public.products enable trigger legacy_scope_business_write;
    alter table public.products enable trigger record_product_selling_price;
    alter table public.stock disable trigger legacy_scope_business_write;
    update public.stock set total_bottles=${2*product.units} where business_id='${depot}' and product_id='${drink}';
    alter table public.stock enable trigger legacy_scope_business_write;
    commit;`);
  let available;
  for(let i=0;i<20;i++){
    available=await ownerClient.rpc("can_use_checkout_mixed_previous_balance",{p_business_id:depot});
    if(!available.error&&available.data===true)break;
    await delay(250);
  }
  assert.ifError(available?.error);assert.equal(available.data,true);
  const foreign=await foreignClient.rpc("can_use_checkout_mixed_previous_balance",{p_business_id:depot});
  assert.ifError(foreign.error);assert.equal(foreign.data,false);
  const balance=()=>Number(sql(`select coalesce((select amount from public.money_owed where business_id='${depot}' and customer_id='${buyer}'),0)`));
  const stock=()=>Number(sql(`select total_bottles from public.stock where business_id='${depot}' and product_id='${drink}'`));
  const saleCount=()=>Number(sql(`select count(*) from public.sales where business_id='${depot}' and customer_id='${buyer}'`));
  const paymentCount=()=>Number(sql(`select count(*) from public.customer_payments where business_id='${depot}' and customer_id='${buyer}'`));
  const latestSale=()=>JSON.parse(sql(`select row_to_json(s) from (select id,request_id,verification_token,receipt_number,total_amount,paid_amount,payment_method,account_receipt,request_payload from public.sales where business_id='${depot}' and customer_id='${buyer}' order by created_at desc,id desc limit 1) s`));
  const assertRow=async(region,label,n)=>{
    const value=await region.getByText(label,{exact:true}).locator("xpath=following-sibling::dd[1]").innerText();
    assert.equal(value.replace(/[₦,\s]/g,""),String(n),label);
  };
  const rows=async(region,pairs)=>{
    await region.waitFor();assert.equal(await region.locator("dt").count(),pairs.length);
    for(const [label,amount] of pairs)await assertRow(region,label,amount);
  };
  const phone=await signIn("rehearsal-owner-a@example.test");
  const checkout="/businesses/"+depot+"/sales";
  try {
    const form=phone.getByRole("region",{name:"Original depot checkout"});
    // Keep the ordinary sticky mobile action contract and exercise the
    // actual hit target. Record geometry and a screenshot before tapping so
    // a layout failure gives useful evidence, never force a click.
    let reviewProofIndex=0;
    const reviewPayment=async name=>{
      const button=form.getByRole("button",{name});
      await button.waitFor();
      await captureProof(phone,button,"mixed-previous-payment-action-"+(++reviewProofIndex));
      const geometry=await button.evaluate(el=>{
        const rect=el.getBoundingClientRect();
        const nav=document.querySelector('nav[aria-label="Mobile shop"]')?.getBoundingClientRect();
        const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
        const hit=document.elementFromPoint(x,y);
        const visualWidth=window.visualViewport?.width??window.innerWidth;
        const overflow=Array.from(document.querySelectorAll("[data-sale-draft], [data-sale-draft] *"))
          .map(node=>{
            const box=node.getBoundingClientRect();
            return {tag:node.tagName,id:node.id||null,
              cls:typeof node.className==="string"?node.className.slice(0,180):null,
              width:Math.round(box.width),left:Math.round(box.left),right:Math.round(box.right),
              scrollWidth:node.scrollWidth,clientWidth:node.clientWidth,minWidth:getComputedStyle(node).minWidth};
          })
          .filter(node=>node.width>visualWidth+1||node.scrollWidth>node.clientWidth+1||
            node.right>visualWidth+1).slice(0,10);
        return {x,y,top:rect.top,bottom:rect.bottom,navTop:nav?.top,
          viewportWidth:window.innerWidth,viewportHeight:window.innerHeight,
          documentWidth:document.documentElement.scrollWidth,overflow,
          visualViewportWidth:window.visualViewport?.width,visualViewportHeight:window.visualViewport?.height,
          visualScale:window.visualViewport?.scale,visualLeft:window.visualViewport?.offsetLeft,
          visualTop:window.visualViewport?.offsetTop,
          hit:hit?.tagName,hitClass:typeof hit?.className==="string"?hit.className:null,
          ownHit:hit!==null&&el.contains(hit),enabled:!el.matches(":disabled")};
      });
      console.log("Mixed payment Review geometry:",JSON.stringify(geometry));
      const phoneWidth=phone.viewportSize()?.width;
      assert.ok(Number.isFinite(phoneWidth)&&geometry.viewportWidth<=phoneWidth+1&&
        geometry.documentWidth<=phoneWidth+1,"Payment must fit the actual phone width without horizontal panning");
      assert.ok(geometry.top>=0&&Number.isFinite(geometry.navTop)&&geometry.bottom<=geometry.navTop+1,
        "Mixed payment Review must remain above the mobile tabs");
      assert.ok(geometry.ownHit&&geometry.enabled&&geometry.x>=0&&geometry.x<geometry.viewportWidth&&
        geometry.y>=0&&geometry.y<geometry.viewportHeight,"Mixed payment Review must be an enabled visible hit target");
      assert.ok(Math.abs(geometry.visualLeft)<=1&&Math.abs(geometry.visualTop)<=1&&
        geometry.x<geometry.visualViewportWidth&&geometry.y<geometry.visualViewportHeight,
        "Review must be inside the currently visible phone viewport");
      // A real phone taps the currently visible point. Playwright locator.click
      // re-centres a sticky button after the hit test, changing the viewport and
      // selecting content underneath. Use actual touch input at the tested point.
      await phone.touchscreen.tap(geometry.x,geometry.y);
    };
    const openSale=async(allReturned=true)=>{
      assert.equal((await phone.goto(app+checkout)).status(),200);
      await form.getByRole("button",{name:new RegExp("^"+name+"\\b")}).click();
      await pickPrice(form,"Wholesale");
      await form.getByRole("list",{name:"Available drinks to choose"}).getByRole("button",{name:product.name}).click();
      await form.getByLabel(/Whole crates/).fill("1");
      await form.getByRole("button",{name:"Add to sale",exact:true}).click();
      await form.getByRole("button",{name:"Next: Empty returns",exact:true}).click();
      await form.getByRole("button",{name:allReturned?"All returned":"Nothing returned",exact:true}).click();
      if(allReturned){
        await form.getByRole("button",{name:"Next: Enter payment",exact:true}).click();
      }else{
        // The earlier combined checkout rehearsal has enabled its deposit
        // quote in this disposable depot. The verified required-deposit panel
        // replaces the generic Next action once a missing return is priced.
        const deposit=form.getByRole("region",{name:"Refundable deposit",exact:true});
        await deposit.getByText("Not part of the drinks bill.",{exact:true}).waitFor();
        await deposit.getByRole("button",{name:"Continue with deposit",exact:true}).click();
      }
    };
    assert.deepEqual([balance(),saleCount(),paymentCount(),stock()],[0,0,0,2*product.units]);
    await openSale();
    await reviewPayment(/^Review · Pay later /);
    await form.getByRole("button",{name:"Continue as credit sale",exact:true}).click();
    await form.getByRole("button",{name:"Confirm & save credit sale",exact:true}).click();
    await phone.getByRole("heading",{name:"Sale recorded",exact:true}).waitFor();
    const credit=latestSale();
    const total=Number(credit.total_amount);
    assert.equal(total,fixturePrice,"The signed credit sale must use the exact synthetic wholesale crate price");
    assert.equal(Number(credit.paid_amount),0);
    assert.deepEqual([balance(),saleCount(),paymentCount(),stock()],[total,1,0,product.units]);
    // Today's drink revenue and the two-method older payment are distinct.
    const paid=total-500, old=300, cash=Math.floor(paid/2), pos=1000, transfer=paid-cash-pos;
    assert.ok(transfer>0);
    const legs=[["Cash","cash",cash,150],["POS","pos",pos,150],["Transfer","transfer",transfer,0]];
    await openSale();
    await form.getByRole("button",{name:"Multiple methods",exact:true}).click();
    const choices=form.getByRole("group",{name:"Select methods received"});
    for(const [label] of legs){
      const button=choices.getByRole("button",{name:label,exact:true});
      if(await button.getAttribute("aria-pressed")!=="true")await button.click();
    }
    await form.getByRole("checkbox",{name:"Pay previous debt too",exact:true}).check();
    for(const [label,,salePart,oldPart] of legs){
      await form.getByLabel(label+" received (₦)",{exact:true}).fill(String(salePart+oldPart));
      await form.getByLabel(label+" for old debt (₦)",{exact:true}).fill(String(oldPart));
    }
    await reviewPayment(/^Review · Collect /);
    await form.getByRole("button",{name:"Continue to save",exact:true}).click();
    await captureProof(phone,form.getByRole("button",{name:"Confirm & save sale",exact:true}),"mixed-previous-balance-review");
    assert.deepEqual([balance(),saleCount(),paymentCount(),stock()],[total,1,0,product.units]);
    const sameRoute=url=>url.pathname===checkout;
    const isSave=req=>req.method()==="POST"&&Boolean(req.headers()["next-action"]);
    let dropped=false;
    const lost=async intercepted=>{
      if(dropped||!isSave(intercepted.request()))return intercepted.continue();
      dropped=true;assert.equal((await intercepted.fetch()).status(),200);await intercepted.abort();
    };
    await phone.route(sameRoute,lost);
    try{
      const failure=phone.waitForEvent("requestfailed",{predicate:req=>sameRoute(new URL(req.url()))&&isSave(req)});
      await form.getByRole("button",{name:"Confirm & save sale",exact:true}).click();await failure;
    }finally{await phone.unroute(sameRoute,lost);}
    const unchanged=()=>assert.deepEqual([balance(),saleCount(),paymentCount(),stock()],[total+200,2,1,0]);
    unchanged();
    await form.getByRole("region",{name:"Check interrupted sale",exact:true}).getByRole("button",{name:"Check Sale",exact:true}).click();
    await form.getByRole("heading",{name:"Sale already recorded",exact:true}).waitFor();
    unchanged();
    const saved=latestSale();
    assert.match(saved.id,/^[0-9a-f-]{36}$/);assert.match(saved.verification_token,/^[a-zA-Z0-9_-]+$/);
    assert.deepEqual([Number(saved.total_amount),Number(saved.paid_amount),saved.payment_method],[total,paid,"mixed"]);
    const payment=JSON.parse(sql(`select row_to_json(p) from (select id,request_id,receipt_number,verification_token,amount,method,owed_after from public.customer_payments where business_id='${depot}' and customer_id='${buyer}') p`));
    assert.match(payment.id,/^[0-9a-f-]{36}$/);assert.match(payment.verification_token,/^[a-zA-Z0-9_-]+$/);
    assert.deepEqual([Number(payment.amount),payment.method,Number(payment.owed_after)],[old,"mixed",total-old]);
    assert.deepEqual(saved.account_receipt,{bd:total,saleTotal:total,paidSale:paid,paidOld:old,collected:paid+old,cd:total+200,debtPaymentReference:payment.receipt_number,oldDebtMethod:"mixed",oldDebtTenders:[{method:"cash",amount:150},{method:"pos",amount:150}]});
    const persisted=JSON.parse(sql(`select json_agg(json_build_array(method,sale_amount,old_debt_amount,old_debt_payment_id) order by method) from public.sale_tender_legs where sale_id='${saved.id}'`));
    assert.deepEqual(persisted,legs.map(([,method,drinks,previous])=>[method,drinks,previous,previous?payment.id:null]));
    assert.equal(sql(`select (request_id=md5('depotflow:tenant-checkout-previous-balance:'||'${saved.request_id}')::uuid)::text from public.customer_payments where id='${payment.id}'`),"true");
    const outside=await foreignClient.rpc("check_business_deposit_sale_request",{p_business_id:depot,p_request_id:saved.request_id,p_close:false});
    assert.equal(outside.error?.code,"42501");
    // Two independent real PostgREST retries of the identical committed
    // synthetic request must both recover the same payment/sale, not repost.
    const payload=saved.request_payload;
    const args={
      p_business_id:depot,p_request_id:saved.request_id,p_customer_id:buyer,
      p_business_date:payload.date,p_paid:paid,p_lines:payload.lines,
      p_returned_crates:payload.returnedCrates,p_returned_bottles:payload.returnedBottles,
      p_opening:total,p_old_amount:old,p_full_tenders:payload.previousBalanceTendersV1,
    };
    assert.deepEqual(args.p_full_tenders,legs.map(([,method,saleAmount,oldDebtAmount])=>({method,saleAmount,oldDebtAmount})));
    const retries=await Promise.all([
      ownerClient.rpc("save_business_sale_with_mixed_previous_balance",args),
      ownerClient.rpc("save_business_sale_with_mixed_previous_balance",{...args,p_full_tenders:[...args.p_full_tenders].reverse()}),
    ]);
    for(const retry of retries){
      assert.ifError(retry.error);
      assert.equal(retry.data.id,saved.id);
      assert.deepEqual(retry.data.fullTenders,args.p_full_tenders);
    }
    unchanged();
    const changed=await ownerClient.rpc("save_business_sale_with_mixed_previous_balance",{
      ...args,p_full_tenders:args.p_full_tenders.map(t=>({...t,oldDebtAmount:t.method==="cash"?100:t.method==="pos"?200:0})),
    });
    assert.equal(changed.error?.code,"22023");
    unchanged();
    const receiptPath=checkout+"/"+saved.id+"/receipt";
    const receiptLink=form.getByRole("link",{name:"View original receipt",exact:true});
    assert.equal(await receiptLink.getAttribute("href"),receiptPath);await receiptLink.click();
    const drinkPairs=[["Cash",cash],["POS",pos],["Bank transfer",transfer]];
    const checkSaleReceipt=async(page)=>{
      await rows(page.getByRole("region",{name:"Verified payment methods",exact:true}),drinkPairs);
      const account=page.getByRole("region",{name:"Customer account at this sale",exact:true});
      await assertRow(account,"Previous balance (B/D)",total);
      await assertRow(account,"This sale",total);
      await account.getByText("How payment was applied",{exact:true}).click();
      await assertRow(account,"Paid toward previous balance",old);
      await assertRow(account,"Paid toward this sale",paid);
      await rows(account.locator('[aria-label="Previous-balance payment methods"]'),[["Previous balance · Cash",150],["Previous balance · POS",150]]);
      await account.getByText("Previous-balance payment receipt: "+payment.receipt_number,{exact:true}).waitFor();
    };
    await checkSaleReceipt(phone);
    await captureProof(phone,phone.getByRole("region",{name:"Customer account at this sale",exact:true}),"mixed-previous-balance-receipt");
    await phone.evaluate(()=>{
      window.mixedPreviousPng=[];
      const original=CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText=function(value,x,y,...rest){window.mixedPreviousPng.push({value:String(value),y});return original.call(this,value,x,y,...rest);};
    });
    const png=phone.waitForEvent("download");await phone.getByRole("button",{name:"Save PNG",exact:true}).click();
    assert.match((await png).suggestedFilename(),/\.png$/);
    const drawing=await phone.evaluate(()=>window.mixedPreviousPng);
    for(const [label,amount] of [...drinkPairs,["Previous balance · Cash",150],["Previous balance · POS",150]])
      assert.ok(drawing.some(l=>l.value===label&&drawing.some(a=>a.y===l.y&&a.value.replace(/[₦,\s]/g,"")===String(amount))),label+" did not appear with the exact amount in PNG");
    const publicContext=await phone.context().browser().newContext();
    try{
      const customer=await publicContext.newPage();
      assert.equal((await customer.goto(app+"/verify/"+saved.verification_token)).status(),200);
      await checkSaleReceipt(customer);
      assert.equal((await customer.goto(app+"/verify/"+payment.verification_token)).status(),200);
      await rows(customer.getByRole("region",{name:"Verified payment methods",exact:true}),[["Cash",150],["POS",150]]);
      assert.equal((await customer.getByText("Amount received",{exact:true}).locator("xpath=following-sibling::p[1]").innerText()).replace(/[₦,\s]/g,""),String(old));
    }finally{await publicContext.close();}
    await phone.goto(app+"/businesses/"+depot+"/records?kind=payment&q="+encodeURIComponent(name));
    await phone.getByText(/Cash.*150.*POS.*150/).waitFor();
    unchanged();
    // Today's single-method or unpaid sale must never be labeled "mixed"
    // simply because the historical repayment uses two methods.
    for(const todayPaid of [1000,0]){
      const oldOpening=balance(), priorSales=saleCount(), priorPayments=paymentCount();
      sql(`begin;
        alter table public.stock disable trigger legacy_scope_business_write;
        update public.stock set total_bottles=${product.units} where business_id='${depot}' and product_id='${drink}' and total_bottles=0;
        alter table public.stock enable trigger legacy_scope_business_write;
        commit;`);
      assert.equal(stock(),product.units);
      await openSale();
      await form.getByRole("button",{name:"Multiple methods",exact:true}).click();
      const choices=form.getByRole("group",{name:"Select methods received"});
      for(const label of ["Cash","POS"]){
        const button=choices.getByRole("button",{name:label,exact:true});
        if(await button.getAttribute("aria-pressed")!=="true")await button.click();
      }
      await form.getByRole("checkbox",{name:"Pay previous debt too",exact:true}).check();
      for(const [label,amount] of [["Cash",todayPaid+150],["POS",150]]){
        await form.getByLabel(label+" received (₦)",{exact:true}).fill(String(amount));
        await form.getByLabel(label+" for old debt (₦)",{exact:true}).fill("150");
      }
      await reviewPayment(todayPaid? /^Review · Collect / : /^Review · Pay later /);
      await form.getByRole("button",{name:todayPaid?"Continue to save":"Continue as credit sale",exact:true}).click();
      await form.getByRole("button",{name:todayPaid?"Confirm & save sale":"Confirm & save credit sale",exact:true}).click();
      await phone.getByRole("heading",{name:"Sale recorded",exact:true}).waitFor();
      const record=latestSale();
      const updatedBalance=oldOpening+total-todayPaid-300;
      assert.deepEqual([balance(),saleCount(),paymentCount(),stock()],[updatedBalance,priorSales+1,priorPayments+1,0]);
      assert.deepEqual([Number(record.total_amount),Number(record.paid_amount),record.payment_method],[total,todayPaid,todayPaid?"cash":"not_recorded"]);
      assert.equal(record.account_receipt.paidSale,todayPaid);
      assert.equal(record.account_receipt.paidOld,300);
      assert.equal(record.account_receipt.cd,updatedBalance);
      const linked=JSON.parse(sql(`select row_to_json(p) from (select id,amount,method,verification_token
        from public.customer_payments where business_id='${depot}' and customer_id='${buyer}'
        and receipt_number='${record.account_receipt.debtPaymentReference}') p`));
      assert.deepEqual([Number(linked.amount),linked.method],[300,"mixed"]);
      assert.deepEqual(JSON.parse(sql(`select json_agg(json_build_array(method,sale_amount,old_debt_amount,old_debt_payment_id) order by method)
        from public.sale_tender_legs where sale_id='${record.id}'`)),
        [["cash",todayPaid,150,linked.id],["pos",0,150,linked.id]]);
      await phone.goto(app+checkout+"/"+record.id+"/receipt");
      assert.equal(await phone.getByRole("region",{name:"Verified payment methods",exact:true}).count(),0);
      const account=phone.getByRole("region",{name:"Customer account at this sale",exact:true});
      await account.getByText("How payment was applied",{exact:true}).click();
      await assertRow(account,"Paid toward this sale",todayPaid);
      await rows(account.locator('[aria-label="Previous-balance payment methods"]'),[["Previous balance · Cash",150],["Previous balance · POS",150]]);
      await captureProof(phone,account,todayPaid?"mixed-previous-single-today":"mixed-previous-unpaid-today");
    }

    // Required refundable deposit is a third, separate money purpose. The
    // fixture alone changes this one synthetic customer's deposit terms.
    const depositOpening=balance(), depositSales=saleCount(), depositPayments=paymentCount();
    const depositCount=()=>Number(sql(`select count(*) from private.sale_deposit_liabilities l join public.sales s
      on s.id=l.sale_id and s.business_id=l.business_id where s.business_id='${depot}' and s.customer_id='${buyer}'`));
    const priorDeposits=depositCount();
    sql(`begin;
      alter table public.customers disable trigger legacy_scope_business_write;
      update public.customers set empties_deposit_required=true where id='${buyer}' and business_id='${depot}';
      alter table public.customers enable trigger legacy_scope_business_write;
      alter table public.stock disable trigger legacy_scope_business_write;
      update public.stock set total_bottles=${product.units} where business_id='${depot}' and product_id='${drink}' and total_bottles=0;
      alter table public.stock enable trigger legacy_scope_business_write;
      commit;`);
    await openSale(false);
    await form.getByRole("button",{name:"Multiple methods",exact:true}).click();
    const depositMethods=form.getByRole("group",{name:"Select methods received"});
    for(const [label] of legs){
      const button=depositMethods.getByRole("button",{name:label,exact:true});
      if(await button.getAttribute("aria-pressed")!=="true")await button.click();
    }
    await form.getByRole("checkbox",{name:"Pay previous debt too",exact:true}).check();
    for(const [label,,salePart,oldPart] of legs){
      await form.getByLabel(label+" received (₦)",{exact:true}).fill(String(salePart+oldPart));
      await form.getByLabel(label+" for old debt (₦)",{exact:true}).fill(String(oldPart));
    }
    await reviewPayment(/^Review · Collect /);
    const choice=form.getByRole("group",{name:"Deposit",exact:true});
    await choice.getByRole("radio",{name:"Enter amount",exact:true}).check();
    const depositAmount=12500;
    await choice.getByRole("textbox",{name:"Deposit amount",exact:true}).fill(String(depositAmount));
    const collected=form.getByRole("region",{name:"Collection breakdown",exact:true});
    await collected.getByLabel("How was the deposit paid?").selectOption("transfer");
    await collected.getByRole("checkbox",{name:"I collected the ₦12,500 deposit",exact:true}).check();
    await form.getByRole("button",{name:"Continue to save",exact:true}).click();
    assert.deepEqual([balance(),saleCount(),paymentCount(),depositCount(),stock()],
      [depositOpening,depositSales,depositPayments,priorDeposits,product.units]);
    await form.getByRole("button",{name:"Confirm & save sale",exact:true}).click();
    await phone.getByRole("heading",{name:"Sale recorded",exact:true}).waitFor();
    const depositSaved=latestSale();
    assert.deepEqual([balance(),saleCount(),paymentCount(),depositCount(),stock()],
      [depositOpening+200,depositSales+1,depositPayments+1,priorDeposits+1,0]);
    assert.deepEqual([depositSaved.account_receipt.paidSale,depositSaved.account_receipt.paidOld,depositSaved.account_receipt.collected],
      [paid,old,paid+old]);
    const depositProof=JSON.parse(sql(`select json_build_object('amount',amount,'method',payment_method,'agreement',agreement)
      from private.sale_deposit_liabilities where sale_id='${depositSaved.id}' and business_id='${depot}'`));
    assert.deepEqual(depositProof,{amount:depositAmount,method:"transfer",agreement:{pricing:"custom",refundPolicy:"per-piece",customAmount:depositAmount}});
    await phone.goto(app+checkout+"/"+depositSaved.id+"/receipt");
    const breakdown=phone.getByRole("region",{name:"Payment breakdown",exact:true});
    await breakdown.getByText("Custom amount",{exact:true}).waitFor();
    await breakdown.locator("dl > div").filter({has:phone.getByText("Refundable deposit",{exact:true})})
      .getByText("₦"+String(depositAmount),{exact:true}).waitFor();
    const account=phone.getByRole("region",{name:"Customer account at this sale",exact:true});
    await account.getByText("How payment was applied",{exact:true}).click();
    await rows(account.locator('[aria-label="Previous-balance payment methods"]'),[["Previous balance · Cash",150],["Previous balance · POS",150]]);
    await captureProof(phone,breakdown,"mixed-previous-required-custom-deposit");
  } finally{await phone.context().close();}
  console.log("PASS: signed mixed previous-balance checkout, actual prior credit, lost-response recovery, exact two-purpose ledger, old debt payment and sale receipts, PNG and no duplicates.");
}
