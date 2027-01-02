import assert from "node:assert/strict";

export async function verifyPausedReturnPhone({page,sql,writerPage,depot,customer,actorId,crate}){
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
  let writeId, committedCall=false;
  const dropAfterCommit=async intercepted=>{
    const id=action(intercepted.request());
    if(!id||committedCall)return intercepted.continue();
    if(writeId)assert.equal(id,writeId,"Explicit retry must use the original writer action");
    writeId=id;committedCall=true;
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
    // Loss before a writer reaches the database leaves the original
    // request pending. Check in an open depot must not replay the writer.
    let droppedBefore=false;
    const dropBeforeCommit=async intercepted=>{
      const id=action(intercepted.request());
      if(!id||droppedBefore)return intercepted.continue();
      droppedBefore=true;writeId=id;await intercepted.abort();
    };
    await page.route(matcher,dropBeforeCommit);
    try{
      const failed=page.waitForEvent("requestfailed",{predicate:req=>Boolean(action(req))});
      await record(page).click();await failed;
    }finally{await page.unroute(matcher,dropBeforeCommit);}
    await check(page).waitFor();
    const firstPending=await marker(page);
    const waitRead=page.waitForEvent("request",{predicate:req=>Boolean(action(req))});
    await check(page).click();
    const openReadId=action(await waitRead);
    assert.notEqual(openReadId,writeId,"Open Check must never call the writer");
    await page.getByRole("alert").getByText("Return not confirmed yet. Keep checking this same return.").waitFor();
    assert.deepEqual(facts(),before);
    assert.equal(await marker(page),firstPending);
    // Seller explicitly retries only the same pending body/reference.
    await page.route(matcher,dropAfterCommit);
    try {
      const failed=page.waitForEvent("requestfailed",{predicate:req=>Boolean(action(req))});
      await page.getByRole("button",{name:"Retry same return",exact:true}).click();
      await failed;
    } finally {await page.unroute(matcher,dropAfterCommit);}
    await check(page).waitFor();
    assert.equal(await marker(page),firstPending);
    assert.deepEqual(facts(),committed);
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
    // A second signed disposable browser context carrying the same exact
    // held reference proves the open-depot Check can positively recover,
    // without modifying the original phone's pending state used below.
    const savedState=await page.context().storageState();
    const openContext=await page.context().browser().newContext({storageState:savedState,viewport:{width:393,height:852},isMobile:true,hasTouch:true});
    try{
      const openPhone=await openContext.newPage();
      assert.equal((await openPhone.goto(writerPage)).status(),200);
      await check(openPhone).waitFor();
      assert.equal(await marker(openPhone),original);
      const openSuccess=openPhone.waitForEvent("request",{predicate:req=>Boolean(action(req))});
      await check(openPhone).click();
      assert.equal(action(await openSuccess),openReadId);
      await openPhone.getByRole("heading",{name:"Return recorded",exact:true}).waitFor();
      assert.equal(await marker(openPhone),null);
      assert.equal(await marker(page),original);
      assert.deepEqual(facts(),committed);
    }finally{await openContext.close();}
    // A historic marker without its original claim may read the receipt for
    // information, but must not clear or retry. Keep the exact bytes.
    const historicEpoch=await page.evaluate(k=>localStorage.getItem(k+":claim-epoch"),key);
    await page.evaluate(k=>localStorage.removeItem(k+":claim-epoch"),key);
    assert.equal((await page.reload()).status(),200);
    const historicRead=page.waitForEvent("request",{predicate:req=>Boolean(action(req))});
    await check(page).click();assert.equal(action(await historicRead),openReadId);
    await page.getByRole("alert").getByText(/This exact return was already recorded/).waitFor();
    assert.equal(await marker(page),original);
    assert.equal(await page.getByRole("heading",{name:"Return recorded",exact:true}).count(),0);
    assert.deepEqual(facts(),committed);
    await page.getByRole("button",{name:"Retry same return",exact:true}).click();
    await page.getByRole("alert").getByText(/older pending return has no safe retry reference/).waitFor();
    assert.equal(await marker(page),original);
    assert.deepEqual(facts(),committed);
    const historicDifferent=JSON.stringify({...held,plan:{...held.plan,bare:[{crateId:crate,quantity:3}]}});
    const historicDrift=async intercepted=>{
      if(action(intercepted.request())!==openReadId)return intercepted.continue();
      const upstream=await intercepted.fetch();assert.equal(upstream.status(),200);
      await setMarker(peer,historicDifferent);
      await intercepted.fulfill({response:upstream});
    };
    await page.route(matcher,historicDrift);
    try{
      await check(page).click();
      await page.getByRole("alert").getByText("This pending return changed while checking. Check it again.").waitFor();
      assert.equal(await marker(page),historicDifferent);
      assert.deepEqual(facts(),committed);
    }finally{await page.unroute(matcher,historicDrift);}
    await setMarker(page,original);
    await page.evaluate(([k,v])=>localStorage.setItem(k+":claim-epoch",v),[key,historicEpoch]);

    const unsupported=await page.context().browser().newContext({storageState:savedState,viewport:{width:393,height:852},isMobile:true,hasTouch:true});
    try{
      await unsupported.addInitScript(()=>Object.defineProperty(navigator,"locks",{value:undefined,configurable:true}));
      const unsupportedPhone=await unsupported.newPage();
      assert.equal((await unsupportedPhone.goto(writerPage)).status(),200);
      let attempted=0;
      await unsupportedPhone.route(matcher,async intercepted=>{if(action(intercepted.request()))attempted++;await intercepted.continue();});
      await check(unsupportedPhone).click();
      await unsupportedPhone.getByRole("alert").getByText(/This browser cannot safely check/).waitFor();
      assert.equal(attempted,0);
      assert.equal(await marker(unsupportedPhone),original);
      assert.deepEqual(facts(),committed);
    }finally{await unsupported.close();}

    active(false);
    assert.equal((await page.reload()).status(),200);
    await page.getByRole("heading",{name:"Check return",exact:true}).waitFor();
    assert.equal(await marker(page),original);
    assert.equal(await record(page).count(),0);

    const runCheck=async ()=>{
      const waiting=page.waitForEvent("request",{predicate:req=>Boolean(action(req))});
      await check(page).click();
      const id=action(await waiting);
      assert.notEqual(id,writeId,"Recovery must not even call the writer action");
      assert.equal(id,openReadId,"Open and paused must use the same receipt reader");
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
    const originalEpoch=await page.evaluate(k=>localStorage.getItem(k+":claim-epoch"),key);
    const epochDrift=async intercepted=>{
      if(action(intercepted.request())!==readId)return intercepted.continue();
      const upstream=await intercepted.fetch();
      assert.equal(upstream.status(),200);
      await peer.evaluate(k=>localStorage.setItem(k+":claim-epoch","changed-during-check"),key);
      await intercepted.fulfill({response:upstream});
    };
    await page.route(matcher,epochDrift);
    try{
      await runCheck();
      await page.getByRole("alert").getByText("This pending return changed while checking. Check it again.").waitFor();
    }finally{await page.unroute(matcher,epochDrift);}
    assert.equal(await marker(page),original);
    assert.deepEqual(facts(),committed);
    await page.evaluate(([k,v])=>{if(v===null)localStorage.removeItem(k+":claim-epoch");else localStorage.setItem(k+":claim-epoch",v);},[key,originalEpoch]);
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
    console.log("PASS: signed phone proved open Check after precommit loss made no writes, explicit Retry committed once, the paused reader kept a real NULL and body/epoch drift pending, then showed the exact receipt and blocked a stale peer.");
    return {id:held.requestId,date:held.date};
  } finally {await peer.close();active(true);}
}
