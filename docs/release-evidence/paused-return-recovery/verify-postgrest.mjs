import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const reader = "find_paused_customer_return_v2";
const writer = "record_customer_return_v2";

export async function verifyPausedReturnReceiptPostgrest({
  sql, ownerClient, foreignClient, anonymousClient, actorId, otherDepot, args,
}) {
  for (const id of [actorId,otherDepot,args.p_business_id,args.p_customer_id,args.p_request_id]) {
    assert.match(id,/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  }
  const d=args.p_business_id;
  const call=async (client,held=args)=>{
    const result=await client.rpc(reader,held);
    assert.ifError(result.error);
    return result.data;
  };
  for(let i=0;i<30;i++){
    const probe=await ownerClient.rpc(reader,args);
    if(!probe.error)break;
    assert.equal(probe.error.code,"PGRST202");
    if(i===29)assert.fail("PostgREST did not expose the disposable return reader");
    await delay(350);
  }
  const gate=async expected=>{
    const result=await ownerClient.rpc("can_record_customer_return_v2",{p_business_id:d});
    assert.ifError(result.error);
    assert.equal(result.data,expected);
  };
  await gate(true);
  const expected={requestId:args.p_request_id,stockPostingVersion:2,crateCredit:2,crateRemaining:3};
  assert.deepEqual(await call(ownerClient),expected,"The same exact reader serves an open depot");
  assert.equal(await call(ownerClient,{...args,p_request_id:crypto.randomUUID()}),null);
  try {
    sql(`update private.customer_return_v2_gate set enabled=false where business_id='${d}'`);
    await gate(false);
    const ledger=()=>sql(`select jsonb_build_array(
      (select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from public.empty_crate_stock x where business_id='${d}'),
      (select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from public.empty_bottle_stock x where business_id='${d}'),
      (select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from public.crate_obligations x where business_id='${d}'),
      (select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from public.bottle_obligations x where business_id='${d}'),
      (select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from private.customer_empty_intake_receipts x where business_id='${d}'),
      (select count(*) from private.customer_return_v2_stock_receipts where business_id='${d}'),
      (select count(*) from private.customer_return_v2_crate_credit where business_id='${d}'))`);
    const before=ledger();
    assert.deepEqual(await call(ownerClient),expected);
    assert.deepEqual(await call(ownerClient),expected,"An exact recheck must be read-only");
    const unknown={...args,p_request_id:crypto.randomUUID()};
    for(const change of [
      unknown, {p_business_id:otherDepot}, {p_customer_id:crypto.randomUUID()},
      {p_business_date:"2020-01-02"}, {p_bare:[]}, {p_complete:null},
      {p_crate_credit:null}, {p_crate_credit:"not an allocation"},
      {p_crate_credit:{...args.p_crate_credit,quantity:"2"}},
    ]) assert.equal(await call(ownerClient,{...args,...change}),null);
    assert.equal(await call(foreignClient),null);
    const anon=await anonymousClient.rpc(reader,args);
    assert.ok(["42501","PGRST202"].includes(anon.error?.code),"Anonymous callers must not execute the reader");
    for(const held of [args,unknown]){
      const retried=await ownerClient.rpc(writer,held);
      assert.equal(retried.error?.code,"42501","The paused writer must still reject both IDs");
    }
    const member=`business_id='${d}' and user_id='${actorId}' and member_kind='owner'`;
    assert.equal(sql(`with changed as (update private.business_memberships set status='disabled'
      where ${member} and status='active' returning 1) select count(*) from changed`),"1");
    try {
      assert.equal(await call(ownerClient),null,"The existing signed JWT is not enough after revocation");
    } finally {
      sql(`update private.business_memberships set status='active' where ${member} and status='disabled'`);
    }
    assert.deepEqual(await call(ownerClient),expected);
    assert.equal(ledger(),before);
    sql(`delete from private.customer_return_v2_gate where business_id='${d}'`);
    try{assert.equal(await call(ownerClient),null,"Missing V2 enrolment must not expose old receipt");}
    finally{sql(`insert into private.customer_return_v2_gate values ('${d}',false)`);}
    assert.equal(ledger(),before);
    assert.equal(sql(`select not exists (
      select 1 from unnest(array['private.customer_empty_intake_receipts',
        'private.customer_return_v2_stock_receipts','private.customer_return_v2_crate_credit']) t(name)
      where has_table_privilege('authenticated',t.name,'SELECT')
        or has_table_privilege('authenticated',t.name,'INSERT')
        or has_table_privilege('authenticated',t.name,'UPDATE')
        or has_table_privilege('authenticated',t.name,'DELETE'))`),"t");
    console.log("PASS: signed open and paused return receipt recovered the exact UUID and allocation; foreign, revoked, anonymous, unknown and changed requests were withheld, both writer calls denied and stock/debt/receipt rows stayed unchanged.");
  } finally {
    sql(`update private.customer_return_v2_gate set enabled=true where business_id='${d}'`);
  }
}
