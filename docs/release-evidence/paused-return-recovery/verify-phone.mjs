import assert from "node:assert/strict";

export async function verifyPausedReturnPhone({page,sql,writerPage,depot,customer,actorId,crate,ownerClient}){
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
  let checkingId;
  const setGateRow=enabled=>sql(`insert into private.customer_return_v2_gate values ('${depot}',${enabled})`);
  const genuineCheck=async()=>{
    const waiting=page.waitForRequest(req=>Boolean(action(req)));
    await check(page).click();
    const id=action(await waiting);
    assert.notEqual(id,writeId,"Held V2 must enter the read-only server action");
    if(checkingId)assert.equal(id,checkingId);
    else checkingId=id;
    return id;
  };
  try {
    await review(peer);
    await review(page);
    assert.equal(await marker(page),null);
    assert.equal(await peer.evaluate(()=>Boolean(navigator.locks)),true);
    const loseBeforeWrite=async intercepted=>{
      const id=action(intercepted.request());
      if(!id||writeId)return intercepted.continue();
      writeId=id;
      await intercepted.abort();
    };
    await page.route(matcher,loseBeforeWrite);
    try {
      const failed=page.waitForEvent("requestfailed",{predicate:req=>Boolean(action(req))});
      await record(page).click();
      await failed;
    } finally {await page.unroute(matcher,loseBeforeWrite);}
    await check(page).waitFor();
    await page.getByRole("alert").getByText("Return not confirmed. Check this same return before entering it again.").waitFor();
    const original=await marker(page);
    const held=JSON.parse(original);
    assert.match(held.requestId,/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
    assert.equal(held.version,2);
    assert.deepEqual(held.plan,{complete:[],bare:[{crateId:crate,quantity:4}],loose:[],credits:[]});
    assert.deepEqual(held.crateCredit,{crateId:crate,expectedOwed:5,quantity:2});
    assert.deepEqual(facts(),before);

    // The staged V2 check cannot reuse or clear a durable held request when
    // Web Locks are unavailable, even if this browser signed in successfully.
    let unlockedPosts=0;
    const observeUnlocked=async intercepted=>{
      if(action(intercepted.request()))unlockedPosts++;
      await intercepted.continue();
    };
    await page.route(matcher,observeUnlocked);
    await page.evaluate(()=>Object.defineProperty(navigator,"locks",{value:undefined,configurable:true}));
    try {
      await check(page).click();
      await page.getByRole("alert").getByText("Could not confirm which return is pending. Check it again.").waitFor();
      assert.equal(unlockedPosts,0);
      assert.equal(await marker(page),original);
      assert.deepEqual(facts(),before);
    } finally {
      await page.evaluate(()=>Reflect.deleteProperty(navigator,"locks"));
      await page.unroute(matcher,observeUnlocked);
    }

    // Deliberately fail the signed capability while the real writer remains
    // enabled. The held action must never fall back to that writer.
    const gateSignature="public.can_record_customer_return_v2(uuid)";
    const originalGate=sql(`select pg_get_functiondef('${gateSignature}'::regprocedure)`);
    assert.ok(originalGate.includes("can_record_customer_return_v2"));
    try {
      sql(`create or replace function public.can_record_customer_return_v2(p_business_id uuid)
        returns boolean language plpgsql stable security definer set search_path=''
        as $body$ begin raise exception 'Disposable capability outage' using errcode='XX000'; end; $body$`);
      const capability=await ownerClient.rpc("can_record_customer_return_v2",{p_business_id:depot});
      assert.equal(capability.error?.code,"XX000");
      await genuineCheck();
      await page.getByRole("alert").getByText("Return not confirmed yet. Keep checking this same return.").waitFor();
      assert.equal(await marker(page),original);
      assert.deepEqual(facts(),before,"Unknown capability must not commit an otherwise valid held return");
    } finally {sql(originalGate);}
    const open=await ownerClient.rpc("can_record_customer_return_v2",{p_business_id:depot});
    assert.ifError(open.error);
    assert.equal(open.data,true);

    await genuineCheck();
    await page.getByRole("alert").getByText("Return not confirmed yet. Keep checking this same return.").waitFor();
    assert.equal(await marker(page),original);
    assert.equal(await page.getByRole("heading",{name:"Return recorded",exact:true}).count(),0);
    assert.deepEqual(facts(),before,"An open gate and a valid held return must not allow Check to commit");
    // The fixture now explicitly enters the original signed writer once. This is
    // not an app fallback. The browser never receives that committed receipt.
    const saved=await ownerClient.rpc("record_customer_return_v2",{
      p_business_id:depot,p_customer_id:customer,p_request_id:held.requestId,
      p_business_date:held.date,p_complete:held.plan.complete,p_bare:held.plan.bare,
      p_loose:held.plan.loose,p_bottle_credits:held.plan.credits,p_crate_credit:held.crateCredit,
    });
    assert.ifError(saved.error);
    assert.equal(saved.data?.requestId,held.requestId);
    assert.equal(saved.data?.stockPostingVersion,2);
    assert.deepEqual(facts(),committed,"The explicit fixture save must post the exact held input once");
    assert.equal(await marker(page),original,"Without a browser write response the held input stays byte-identical");
    assert.equal(sql(`select count(*) from private.customer_empty_intake_receipts
      where business_id='${depot}' and customer_id='${customer}' and actor_id='${actorId}'
        and request_id='${held.requestId}'`),"1");
    active(false);
    assert.equal((await page.reload()).status(),200);
    await page.getByRole("heading",{name:"Check return",exact:true}).waitFor();
    assert.equal(await marker(page),original);
    assert.equal(await record(page).count(),0);

    const runCheck=genuineCheck;
    // A missing reader must not turn a Check into a write or clear the marker.
    const readerSig="public.find_paused_customer_return_v2(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,jsonb)";
    sql(`alter function ${readerSig} rename to fixture_held_receipt_reader_offline`);
    try {
      await runCheck();
      await page.getByRole("alert").getByText("Return not confirmed yet. Keep checking this same return.").waitFor();
      assert.equal(await marker(page),original);
      assert.equal(await page.getByRole("heading",{name:"Return recorded",exact:true}).count(),0);
      assert.deepEqual(facts(),committed);
    } finally {
      sql("alter function public.fixture_held_receipt_reader_offline(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb,jsonb) rename to find_paused_customer_return_v2");
    }
    // A missing gate row is not a pause, even with an exact committed receipt.
    sql(`delete from private.customer_return_v2_gate where business_id='${depot}'`);
    try {
      assert.equal((await page.reload()).status(),200);
      await runCheck();
      await page.getByRole("alert").getByText("Return not confirmed yet. Keep checking this same return.").waitFor();
      assert.equal(await marker(page),original);
      assert.equal(await page.getByRole("heading",{name:"Return recorded",exact:true}).count(),0);
      assert.deepEqual(facts(),committed);
    } finally {setGateRow(false);}
    const drift=JSON.stringify({...held,plan:{...held.plan,bare:[{crateId:crate,quantity:3}]}});
    await setMarker(page,drift);
    assert.equal((await page.reload()).status(),200);
    const readId=await runCheck();
    await page.getByRole("alert").getByText("Return not confirmed yet. Keep checking this same return.").waitFor();
    assert.equal(await marker(page),drift,"A real NULL exact lookup must not discard the pending UUID or body");
    assert.equal(await page.getByRole("heading",{name:"Return recorded",exact:true}).count(),0);
    assert.deepEqual(facts(),committed);

    // Let a real positive receipt arrive late. Both a changed body and
    // a changed claim epoch with byte-identical input must stay held.
    for(const change of ["body","epoch"]){
      await setMarker(page,original);
      assert.equal((await page.reload()).status(),200);
      const settleStaleReply=async intercepted=>{
        if(action(intercepted.request())!==readId)return intercepted.continue();
        const upstream=await intercepted.fetch();
        assert.equal(upstream.status(),200);
        if(change==="body")await setMarker(peer,drift);
        else await peer.evaluate(k=>localStorage.setItem(k+":claim-epoch","fixture-new-epoch"),key);
        await intercepted.fulfill({response:upstream});
      };
      await page.route(matcher,settleStaleReply);
      try {
        assert.equal(await runCheck(),readId);
        await page.getByRole("alert").getByText("This pending return changed while checking. Check it again.").waitFor();
      } finally {await page.unroute(matcher,settleStaleReply);}
      assert.equal(await marker(page),change==="body"?drift:original,"Late confirmation must preserve the held change");
      assert.equal(await page.getByRole("heading",{name:"Return recorded",exact:true}).count(),0);
      assert.deepEqual(facts(),committed);
    }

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
    console.log("PASS: signed held return did not write during a real capability outage; open Check stayed read-only; explicit fixture write committed once; missing reader/gate/NULL/late epoch stayed held; explicit pause recovered the exact receipt and rejected the stale peer.");
    return {id:held.requestId,date:held.date};
  } finally {await peer.close();active(true);}
}
