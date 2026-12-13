import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

// Actual disposable PostgreSQL and signed owner tokens. No live connections.
export async function verifyRegisteredCountApi({sql,owner,other,depot,interrupted}) {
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
    const closed=await owner.rpc("close_business_empty_crate_count",checkArgs(loser.p_request));
    assert.ifError(closed.error);
    assert.equal(closed.data.status,"closed");
    // Use the fresh stock revisions so only the explicit close denies this save.
    const late=await save(owner,countPayload(after.data,loser.p_request,1));
    assert.equal(late.error?.code,"23514");
    const still=await read();
    assert.ifError(still.error);
    assert.deepEqual(still.data,after.data);
    assert.equal(countRows(),initialRows+1);

    setScope(false,false);
    await expectAccess("paused");
    await expectNoAccess(access(other));
    assert.equal((await read()).error?.code,"42501");
    assert.equal((await save(owner,countPayload(after.data,randomUUID(),1))).error?.code,"42501");
    const recovered=await owner.rpc("check_business_empty_crate_count",checkArgs(winner.p_request));
    assert.ifError(recovered.error);
    assert.deepEqual(recovered.data,receipt);
    const closeAfterSave=await owner.rpc("close_business_empty_crate_count",checkArgs(winner.p_request));
    assert.ifError(closeAfterSave.error);
    assert.deepEqual(closeAfterSave.data,receipt);
    assert.equal((await other.rpc("check_business_empty_crate_count",checkArgs(winner.p_request))).error?.code,"42501");
    assert.equal(wide(),"f");
    assert.equal(countRows(),initialRows+1);
    console.log("PASS: registered Count access exposes only read, write or paused to the exact owner and crate type.");
    console.log("PASS: signed registered Count commits one racing request, fences the stale attempt, and recovers its original dated split during pause without a second count.");
  } finally {
    try { setScope(false,false); }
    finally {
      sql("update private.business_crate_count_gate set enabled="+(priorWide==="t"?"true":"false")+" where singleton");
    }
  }
}
