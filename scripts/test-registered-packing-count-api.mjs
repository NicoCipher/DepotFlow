import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

// Actual disposable PostgreSQL and signed owner tokens. No live connections.
export async function verifyRegisteredCountApi({app,sql,signIn,owner,other,depot,interrupted}) {
  assert.equal(process.env.DB_URL,"postgresql://postgres:postgres@127.0.0.1:54322/postgres");
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,"http://127.0.0.1:54321");
  assert.equal(depot,"a7300000-0000-4000-9000-000000000001");
  const type=interrupted.draft.packing.selected[0].crateTypeId;
  assert.match(type,/^[0-9a-f-]{36}$/);
  const wide=()=>sql("select enabled from private.business_crate_count_gate where singleton");
  const setScope=(read,write)=>sql(`update private.packing_count_review_scope set enabled=${read},write_enabled=${write}
    where (business_id,crate_type_id)=('${depot}','${type}')`);
  const countRows=()=>Number(sql(`select count(*) from private.combined_physical_crate_counts where business_id='${depot}'`));
  const read=()=>owner.rpc("owner_review_registered_packing_count",{p_business:depot,p_type:type});
  const save=(client,body)=>client.rpc("owner_save_registered_packing_count",body);
  const register=(client,body)=>client.rpc("owner_register_packing_count_intent",body);
  const closeScoped=(client,id,crate=type)=>client.rpc("owner_close_registered_packing_count",{
    p_business:depot,p_type:crate,p_request:id,
  });
  const abandon=(client,id,crate=type)=>client.rpc("owner_abandon_unstarted_packing_count",{
    p_business:depot,p_type:crate,p_request:id,
  });
  const access=(client,crate=type,business=depot)=>client.rpc("owner_registered_packing_count_access",{
    p_business:business,p_type:crate,
  });
  const expectAccess=async(mode)=>{
    const result=await access(owner);
    assert.ifError(result.error);
    assert.equal(result.data,mode);
  };
  const expectNoAccess=async(attempt)=>{
    const result=await attempt;
    assert.equal(result.error?.code,"42501",result.error?.message);
    assert.equal(result.data,null);
  };
  const checkArgs=id=>({p_business_id:depot,p_request_id:id});
  const countPayload=(draft,request,delta)=>({
    p_business:depot,p_request:request,p_type:type,p_date:draft.businessDate,
    p_total:draft.ordinary+draft.packing+delta,p_ordinary:draft.ordinary,
    p_ordinary_revision:draft.ordinaryRevision,p_packing:draft.packing,p_packing_revision:draft.packingRevision,
  });
  // The shared checkout fixture enables ordinary Count. Test the independent
  // pilot in isolation, then restore the fixture for subsequent sales checks.
  const priorWide=wide();
  assert.match(priorWide,/^[tf]$/);
  const initialRows=countRows();
  try {
    sql("update private.business_crate_count_gate set enabled=false where singleton");
    assert.equal(wide(),"f");
    setScope(true,false);
    const initial=await read();
    assert.ifError(initial.error);
    assert.equal(initial.data.crateTypeId,type);
    assert.ok(initial.data.packing>=1);
    const one=countPayload(initial.data,randomUUID(),1);
    const two=countPayload(initial.data,randomUUID(),2);
    // NOTIFY refreshes PostgREST asynchronously. Only retry missing schema
    // metadata; the write switch remains off, so this probe cannot save.
    let disabled=await save(owner,one);
    for(let n=0;disabled.error?.code==="PGRST202" && n<20;n++) {
      await delay(100);
      disabled=await save(owner,one);
    }
    assert.equal(disabled.error?.code,"42501",disabled.error?.message);
    assert.equal(countRows(),initialRows);
    await expectAccess("read");
    await expectNoAccess(access(other));
    await expectNoAccess(access(owner,randomUUID()));
    await expectNoAccess(access(owner,type,randomUUID()));
    setScope(true,true);
    await expectAccess("write");
    const direct=await owner.rpc("count_business_empty_crates",{
      p_business_id:depot,p_request_id:randomUUID(),p_crate_type_id:type,p_business_date:one.p_date,
      p_quantity:initial.data.ordinary+1,p_expected_quantity:initial.data.ordinary,
    });
    assert.equal(direct.error?.code,"42501");
    assert.equal((await save(other,one)).error?.code,"42501");
    assert.equal((await register(other,one)).error?.code,"42501");
    assert.equal((await save(owner,one)).error?.code,"23514");
    assert.equal((await closeScoped(owner,one.p_request)).error?.code,"42501");
    for(const candidate of [one,two]) {
      const first=await register(owner,candidate), repeated=await register(owner,candidate);
      assert.ifError(first.error);
      assert.ifError(repeated.error);
      assert.equal(first.data,true);
      assert.equal(repeated.data,true);
    }
    assert.equal((await register(owner,{...one,p_total:one.p_total+1})).error?.code,"23514");
    assert.equal((await closeScoped(owner,one.p_request,randomUUID())).error?.code,"42501");
    assert.equal((await closeScoped(other,one.p_request)).error?.code,"42501");

    // Simulate two signed checkout tabs using precisely the same read snapshot.
    const attempts=[one,two];
    const responses=await Promise.all(attempts.map(body=>save(owner,body)));
    const success=responses.findIndex(r=>!r.error);
    assert.ok(success>=0);
    const winner=attempts[success], loser=attempts[1-success], receipt=responses[success].data;
    assert.equal(responses[1-success].error?.code,"40001");
    assert.equal(receipt.status,"recorded");
    assert.equal(receipt.businessDate,winner.p_date);
    assert.equal(receipt.totalPhysical,winner.p_total);
    assert.equal(receipt.reservedPacking,initial.data.packing);
    assert.equal(countRows(),initialRows+1);
    const after=await read();
    assert.ifError(after.error);
    assert.equal(after.data.ordinary,winner.p_total-winner.p_packing);
    assert.equal(after.data.packing,initial.data.packing);
    const replay=await save(owner,winner);
    assert.ifError(replay.error);
    assert.deepEqual(replay.data,receipt);

    const absent=await owner.rpc("check_business_empty_crate_count",checkArgs(loser.p_request));
    assert.ifError(absent.error);
    assert.equal(absent.data.status,"unresolved");
    const closed=await closeScoped(owner,loser.p_request);
    assert.ifError(closed.error);
    assert.equal(closed.data.status,"closed");
    // The exact frozen payload must hit its closed fence before old revisions.
    const late=await save(owner,loser);
    assert.equal(late.error?.code,"23514");
    assert.match(late.error?.message,/closed and cannot be saved/);
    const still=await read();
    assert.ifError(still.error);
    assert.deepEqual(still.data,after.data);
    assert.equal(countRows(),initialRows+1);

    const unsaved=countPayload(after.data,randomUUID(),1);
    const unsavedIntent=await register(owner,unsaved);
    assert.ifError(unsavedIntent.error);
    assert.equal(unsavedIntent.data,true);
    assert.equal((await abandon(owner,unsaved.p_request)).error?.code,"40001");
    const neverStarted=countPayload(after.data,randomUUID(),1);
    setScope(false,false);
    await expectAccess("paused");
    await expectNoAccess(access(other));
    assert.equal((await read()).error?.code,"42501");
    assert.equal((await save(owner,countPayload(after.data,randomUUID(),1))).error?.code,"42501");
    const recovered=await owner.rpc("check_business_empty_crate_count",checkArgs(winner.p_request));
    assert.ifError(recovered.error);
    assert.deepEqual(recovered.data,receipt);
    const closeAfterSave=await closeScoped(owner,winner.p_request);
    assert.ifError(closeAfterSave.error);
    assert.deepEqual(closeAfterSave.data,receipt);
    assert.equal((await other.rpc("check_business_empty_crate_count",checkArgs(winner.p_request))).error?.code,"42501");
    assert.equal(wide(),"f");
    assert.equal(countRows(),initialRows+1);
    const auth=await owner.auth.getUser();
    assert.ifError(auth.error);
    const ownerId=auth.data.user?.id;
    assert.match(ownerId,/^[0-9a-f-]{36}$/);
    const slot=`depotflow:depot-crate-count:v1:${depot}:${ownerId}`;
    const pending={version:2,ownerId,businessId:depot,crateTypeId:type,requestId:winner.p_request,
      businessDate:winner.p_date,totalPhysical:winner.p_total,ordinary:winner.p_ordinary,
      ordinaryRevision:winner.p_ordinary_revision,packing:winner.p_packing,packingRevision:winner.p_packing_revision};
    const phone=await signIn("rehearsal-owner-a@example.test");
    const foreignPhone=await signIn("rehearsal-owner-b@example.test");
    try {
      assert.equal(app,"http://127.0.0.1:3000");
      const url=`${app}/businesses/${depot}/stock/count-crates/${type}`;
      assert.equal((await foreignPhone.goto(url)).status(),404);
      assert.equal((await phone.goto(url)).status(),200);
      const panel=phone.getByRole("region",{name:"Previous crate count",exact:true});
      await panel.getByRole("heading",{name:"Crate count paused",exact:true}).waitFor();
      assert.equal(await panel.getByRole("button").count(),0);
      assert.equal(await phone.getByRole("region",{name:"Physical crate count",exact:true}).count(),0);
      assert.equal(await panel.locator("input,form,dl,time").count(),0);
      await phone.evaluate(({slot,pending})=>localStorage.setItem(slot,JSON.stringify(pending)),{slot,pending});
      assert.equal((await phone.reload()).status(),200);
      await panel.getByRole("button",{name:"Check previous count",exact:true}).click();
      await panel.getByRole("status").waitFor();
      assert.equal(await panel.locator("time").getAttribute("datetime"),winner.p_date);
      assert.match(await panel.getByRole("status").innerText(),new RegExp(`Count recorded: ${winner.p_total} physical crates`));
      assert.deepEqual(await phone.evaluate(key=>JSON.parse(localStorage.getItem(key)),slot),pending);
      await panel.getByRole("button",{name:"Done",exact:true}).click();
      await panel.getByRole("button",{name:"Done",exact:true}).waitFor({state:"detached"});
      assert.equal(await phone.evaluate(key=>localStorage.getItem(key),slot),null);
      assert.equal(countRows(),initialRows+1);
      console.log("PASS: signed mobile Stock Count recovers and acknowledges the original dated receipt while paused without another write.");
      const cancelDraft={...pending,requestId:unsaved.p_request,totalPhysical:unsaved.p_total,
        ordinary:unsaved.p_ordinary,ordinaryRevision:unsaved.p_ordinary_revision,
        packing:unsaved.p_packing,packingRevision:unsaved.p_packing_revision};
      await phone.evaluate(({slot,cancelDraft})=>localStorage.setItem(slot,JSON.stringify(cancelDraft)),{slot,cancelDraft});
      assert.equal((await phone.reload()).status(),200);
      const cancel=panel.getByRole("button",{name:"Cancel this count",exact:true});
      await cancel.click();
      await panel.getByRole("button",{name:"Keep count",exact:true}).click();
      const beforeConfirmation=await owner.rpc("check_business_empty_crate_count",checkArgs(unsaved.p_request));
      assert.ifError(beforeConfirmation.error);
      assert.equal(beforeConfirmation.data.status,"unresolved");
      await cancel.click();
      await panel.getByRole("button",{name:"Close without saving",exact:true}).click();
      await panel.getByRole("status").waitFor();
      assert.equal(await panel.getByRole("status").innerText(),"Count closed. Stock was not changed.");
      assert.deepEqual(await phone.evaluate(key=>JSON.parse(localStorage.getItem(key)),slot),cancelDraft);
      const closedByPhone=await closeScoped(owner,unsaved.p_request);
      assert.ifError(closedByPhone.error);
      assert.equal(closedByPhone.data.status,"closed");
      await panel.getByRole("button",{name:"Done",exact:true}).click();
      await panel.getByRole("button",{name:"Done",exact:true}).waitFor({state:"detached"});
      assert.equal(await phone.evaluate(key=>localStorage.getItem(key),slot),null);
      assert.equal(countRows(),initialRows+1);
      console.log("PASS: signed mobile Count closes only after confirmation, retains the pending marker until Done, and does not touch stock.");
      // No save or registration reached the server for this local marker.
      const neverDraft={...cancelDraft,requestId:neverStarted.p_request};
      assert.equal((await abandon(other,neverStarted.p_request)).error?.code,"42501");
      assert.equal((await abandon(owner,neverStarted.p_request,randomUUID())).error?.code,"42501");
      await phone.evaluate(({slot,neverDraft})=>localStorage.setItem(slot,JSON.stringify(neverDraft)),{slot,neverDraft});
      assert.equal((await phone.reload()).status(),200);
      await panel.getByRole("button",{name:"Cancel this count",exact:true}).click();
      await panel.getByRole("button",{name:"Close without saving",exact:true}).click();
      await panel.getByRole("status").waitFor();
      assert.equal(await panel.getByRole("status").innerText(),"Count closed. Stock was not changed.");
      assert.deepEqual(await phone.evaluate(key=>JSON.parse(localStorage.getItem(key)),slot),neverDraft);
      assert.equal(sql(`select count(*) from private.business_empty_crate_count_fences
        where (business_id,request_id)=('${depot}','${neverStarted.p_request}')`),"0");
      await panel.getByRole("button",{name:"Done",exact:true}).click();
      await panel.getByRole("button",{name:"Done",exact:true}).waitFor({state:"detached"});
      assert.equal(await phone.evaluate(key=>localStorage.getItem(key),slot),null);
      setScope(true,true);
      const blockedLate=await register(owner,neverStarted);
      assert.equal(blockedLate.error?.code,"23514");
      assert.match(blockedLate.error?.message,/closed before it could start/);
      setScope(false,false);
      assert.equal(countRows(),initialRows+1);
      console.log("PASS: signed mobile closes a Count that never reached the server without fencing ordinary Counts or allowing a late packing save.");
    } finally {
      await Promise.all([phone.context().close(),foreignPhone.context().close()]);
    }
    const beforeMobile=countRows();
    setScope(true,true);
    const mobileStart=await read();
    assert.ifError(mobileStart.error);
    const activePhone=await signIn("rehearsal-owner-a@example.test");
    try {
      const url=`${app}/businesses/${depot}/stock/count-crates/${type}`;
      assert.equal((await activePhone.goto(url)).status(),200);
      const panel=activePhone.getByRole("region",{name:"Physical crate count",exact:true});
      const nextPhysical=mobileStart.data.ordinary+mobileStart.data.packing+1;
      await panel.getByLabel("Crates counted",{exact:true}).fill(String(nextPhysical));
      await panel.getByRole("button",{name:"Review count",exact:true}).click();
      await panel.getByRole("group",{name:"Review physical count",exact:true}).waitFor();
      assert.equal(countRows(),beforeMobile,"Review must not move stock");
      let dropped=0;
      await activePhone.route(url,async route=>{
        if(!dropped && route.request().method()==="POST" && route.request().headers()["next-action"]){
          const reply=await route.fetch();
          assert.equal(reply.ok(),true);
          dropped++;
          return route.abort();
        }
        return route.continue();
      });
      await panel.getByRole("button",{name:"Save count",exact:true}).click();
      await activePhone.waitForFunction(key=>Boolean(localStorage.getItem(key)),slot);
      await panel.getByRole("button",{name:"Check previous count",exact:true}).waitFor();
      assert.equal(dropped,1);
      assert.equal(countRows(),beforeMobile+1);
      await activePhone.unroute(url);
      assert.equal((await activePhone.reload()).status(),200);
      assert.equal(await panel.getByLabel("Crates counted",{exact:true}).count(),0);
      await panel.getByRole("button",{name:"Check previous count",exact:true}).click();
      await panel.getByRole("status").waitFor();
      assert.match(await panel.getByRole("status").innerText(),new RegExp(`Count recorded: ${nextPhysical} physical crates`));
      assert.equal(await panel.locator("time").last().getAttribute("datetime"),mobileStart.data.businessDate);
      await panel.getByRole("button",{name:"Done",exact:true}).click();
      await panel.getByRole("button",{name:"Done",exact:true}).waitFor({state:"detached"});
      assert.equal(await activePhone.evaluate(key=>localStorage.getItem(key),slot),null);
      assert.equal(countRows(),beforeMobile+1);
      const saved=await read();
      assert.ifError(saved.error);
      assert.equal(saved.data.ordinary,mobileStart.data.ordinary+1);
      assert.equal(saved.data.packing,mobileStart.data.packing);
      console.log("PASS: signed mobile reviews and saves a single physical Count; a lost reply recovers exact stock without resubmission.");
    } finally {
      await activePhone.context().close();
    }
    console.log("PASS: scoped Count binds the exact request, denies foreign and unbound close, and fences a late save.");
    console.log("PASS: registered Count access exposes only read, write or paused to the exact owner and crate type.");
    console.log("PASS: signed registered Count commits one racing request, fences the stale attempt, and recovers its original dated split during pause without a second count.");
  } finally {
    try { setScope(false,false); }
    finally {
      sql("update private.business_crate_count_gate set enabled="+(priorWide==="t"?"true":"false")+" where singleton");
    }
  }
}
