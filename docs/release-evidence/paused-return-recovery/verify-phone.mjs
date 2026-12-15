import assert from "node:assert/strict";

export async function verifyPausedReturnPhone({page,sql,writerPage,depot,customer,actorId,crate,unmodifiedOwnerClient}){
  for(const id of [depot,customer,actorId,crate])assert.match(id,/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  assert.equal(page.viewportSize()?.width,393);
  const pathname=new URL(writerPage).pathname;
  const key=`depotflow:customer-empties-intake:${actorId}:${depot}:${customer}`;
  const marker=target=>target.evaluate(k=>localStorage.getItem(k),key);
  const setMarker=(target,raw)=>target.evaluate(([k,v])=>localStorage.setItem(k,v),[key,raw]);
  const action=req=>new URL(req.url()).pathname===pathname&&req.method()==="POST"&&req.headers()["next-action"];
  const matcher=url=>url.pathname===pathname;
  const active=enabled=>sql(`update private.customer_return_v2_gate set enabled=${enabled} where business_id='${depot}'`);
  const facts=()=>JSON.parse(sql(`select jsonb_build_object(
    'bare',(select coalesce(sum(quantity),0) from public.empty_crate_stock where business_id='${depot}' and crate_type_id='${crate}'),
    'owed',(select quantity from public.crate_obligations where business_id='${depot}' and customer_id='${customer}' and crate_type_id='${crate}'),
    'intakes',(select count(*) from private.customer_empty_intake_receipts where business_id='${depot}'),
    'markers',(select count(*) from private.customer_return_v2_stock_receipts where business_id='${depot}'),
    'credits',(select count(*) from private.customer_return_v2_crate_credit where business_id='${depot}'))`));
  const before=facts();
  const committed={bare:before.bare+4,owed:3,intakes:before.intakes+1,markers:before.markers+1,credits:before.credits+1};
  assert.equal(before.owed,5);
  const review=async target=>{
    assert.equal((await target.goto(writerPage)).status(),200);
    await target.getByText("Bare crates and loose bottles",{exact:true}).click();
    await target.getByLabel("Add crate type",{exact:true}).selectOption(crate);
    await target.getByRole("textbox",{name:/Synthetic regular NB repeat guard.*12 pockets/}).fill("4");
    await target.getByRole("button",{name:"Review return",exact:true}).click();
    const apply=target.getByRole("group",{name:"Apply crates to the balance",exact:true});
    await apply.getByRole("combobox",{name:"Crate type",exact:true}).selectOption(crate);
    await apply.getByLabel(/How many to apply/).fill("2");
    await target.getByText("Crates: 2 applied · 3 still owed.",{exact:true}).waitFor();
  };
  const record=target=>target.getByRole("button",{name:"Record return",exact:true});
  const check=target=>target.getByRole("button",{name:"Check same return",exact:true});
  const peer=await page.context().newPage();
  await peer.addInitScript(k=>{
    window.addEventListener("storage",event=>{
      if(event.key===k||event.key===k+":claim-epoch")event.stopImmediatePropagation();
    },true);
  },key);
  let writeId;
  const dropAfterCommit=async intercepted=>{
    const id=action(intercepted.request());
    if(!id||writeId)return intercepted.continue();
    writeId=id;
    const upstream=await intercepted.fetch();
    assert.equal(upstream.status(),200);
    assert.deepEqual(facts(),committed,"The genuine write must be committed before losing the reply");
    await intercepted.abort();
  };
  try {
    await review(peer);
    await review(page);
    assert.equal(await marker(page),null);
    assert.equal(await peer.evaluate(()=>Boolean(navigator.locks)),true);
    await page.route(matcher,dropAfterCommit);
    try {
      const failed=page.waitForEvent("requestfailed",{predicate:req=>Boolean(action(req))});
      await record(page).click();
      await failed;
    } finally {await page.unroute(matcher,dropAfterCommit);}
    await check(page).waitFor();
    await page.getByRole("alert").getByText("Return not confirmed. Check this same return before entering it again.").waitFor();
    const original=await marker(page);
    const held=JSON.parse(original);
    assert.match(held.requestId,/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
    assert.equal(held.version,2);
    assert.deepEqual(held.plan,{complete:[],bare:[{crateId:crate,quantity:4}],loose:[],credits:[]});
    assert.deepEqual(held.crateCredit,{crateId:crate,expectedOwed:5,quantity:2});
    assert.equal(sql(`select count(*) from private.customer_empty_intake_receipts
      where business_id='${depot}' and customer_id='${customer}' and actor_id='${actorId}'
        and request_id='${held.requestId}'`),"1");
    active(false);
    assert.equal((await page.reload()).status(),200);
    await page.getByRole("heading",{name:"Check return",exact:true}).waitFor();
    assert.equal(await marker(page),original);
    assert.equal(await record(page).count(),0);

    // Negative control: after the guarded overlay has been restored and
    // Next restarted, run the exact same committed lost-reply journey.
    // The staged read endpoint can recover the receipt, but unchanged
    // application code still sends this button to the original writer.
    if(unmodifiedOwnerClient){
      const reply=await unmodifiedOwnerClient.rpc("find_paused_customer_return_v2",{
        p_business_id:depot,p_customer_id:customer,p_request_id:held.requestId,
        p_business_date:held.date,p_complete:[],p_bare:[{crateId:crate,quantity:4}],p_loose:[],
        p_bottle_credits:[],p_crate_credit:{crateId:crate,expectedOwed:5,quantity:2},
      });
      assert.ifError(reply.error);
      assert.deepEqual(reply.data,{
        requestId:held.requestId,stockPostingVersion:2,crateCredit:2,crateRemaining:3,
      });
      const request=page.waitForRequest(req=>Boolean(action(req)));
      await check(page).click();
      const attempted=await request;
      assert.equal(action(attempted),writeId,"The unchanged paused button still uses the original writer");
      assert.ok(attempted.postData()?.includes(held.requestId),"The writer retry did not carry the held UUID");
      await page.getByRole("alert").getByText("Return not confirmed. Check the same return before entering it again.").waitFor();
      assert.equal(await marker(page),original);
      assert.equal(await page.getByRole("heading",{name:"Return recorded",exact:true}).count(),0);
      assert.deepEqual(facts(),committed);
      console.log("PASS: unchanged signed phone held the exact pending return; the paused button retried the writer and could not show the receipt that the disposable authenticated reader recovered.");
      return {id:held.requestId,date:held.date};
    }

    const runCheck=async ()=>{
      const waiting=page.waitForEvent("request",{predicate:req=>Boolean(action(req))});
      await check(page).click();
      const id=action(await waiting);
      assert.notEqual(id,writeId,"Recovery must not even call the writer action");
      return id;
    };
    const drift=JSON.stringify({...held,plan:{...held.plan,bare:[{crateId:crate,quantity:3}]}});
    await setMarker(page,drift);
    assert.equal((await page.reload()).status(),200);
    const readId=await runCheck();
    await page.getByRole("alert").getByText("Return not confirmed yet. Keep checking this same return.").waitFor();
    assert.equal(await marker(page),drift,"A real NULL exact lookup must not discard the pending UUID or body");
    assert.equal(await page.getByRole("heading",{name:"Return recorded",exact:true}).count(),0);
    assert.deepEqual(facts(),committed);

    // Let the real lookup return a positive receipt for the original body,
    // but change the marker in another tab before the phone receives it.
    await setMarker(page,original);
    assert.equal((await page.reload()).status(),200);
    const settleStaleReply=async intercepted=>{
      if(action(intercepted.request())!==readId)return intercepted.continue();
      const upstream=await intercepted.fetch();
      assert.equal(upstream.status(),200);
      await setMarker(peer,drift);
      await intercepted.fulfill({response:upstream});
    };
    await page.route(matcher,settleStaleReply);
    try {
      assert.equal(await runCheck(),readId);
      await page.getByRole("alert").getByText("This pending return changed while checking. Check it again.").waitFor();
    } finally {await page.unroute(matcher,settleStaleReply);}
    assert.equal(await marker(page),drift,"A late confirmation must not clear different held bytes");
    assert.equal(await page.getByRole("heading",{name:"Return recorded",exact:true}).count(),0);
    assert.deepEqual(facts(),committed);

    await setMarker(page,original);
    assert.equal((await page.reload()).status(),200);
    assert.equal(await runCheck(),readId);
    await page.getByRole("heading",{name:"Return recorded",exact:true}).waitFor();
    await page.waitForFunction(k=>localStorage.getItem(k)===null,key);
    assert.deepEqual(facts(),committed);
    assert.equal(await record(peer).count(),1,"The suppressed peer retained an otherwise stale review");
    let peerPosts=0;
    const observe=async intercepted=>{
      if(action(intercepted.request()))peerPosts++;
      await intercepted.continue();
    };
    await peer.route(matcher,observe);
    await record(peer).click();
    await peer.getByRole("alert").getByText("Another tab started a return. Review these counts again before recording.").waitFor();
    assert.equal(peerPosts,0);
    assert.equal(await marker(peer),null);
    assert.deepEqual(facts(),committed);
    console.log("PASS: signed phone lost only the committed response, reloaded after pause with the same UUID, kept a real NULL and stale reply pending, then showed one exact receipt and blocked the stale peer without another write.");
    return {id:held.requestId,date:held.date};
  } finally {await peer.close();active(true);}
}
