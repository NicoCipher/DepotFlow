// Exact #403 reader comparison against the current disposable GoTrue/PostgREST
// checkout. No current app route is added and no writer or gate is changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const rpc="owner_empty_crate_count_activity";
const signature="public."+rpc+"(uuid,date,timestamptz,uuid)";
const originalProjectionAnchor="   where e.business_id=p_business_id and e.actor_id=v_actor\n";
const exclusion=String.raw`     -- Opening counts use this same ledger but also carry an immutable
     -- same-depot/request crate-opening marker from their write transaction.
     and not exists (
       select 1 from private.business_physical_opening_lines opening
       where opening.business_id=e.business_id and opening.request_id=e.request_id and opening.kind='crate'
     )
`;
const d="a7300000-0000-4000-9000-000000000001";
const crate="e2258000-0000-4000-9000-000000000112";
const ordinary="a7330000-0000-4000-9000-000000000101";
const opening="a7330000-0000-4000-9000-000000000102";
const originalDay="2026-12-11";
const born="2026-12-14T12:00:00.123456Z";

export async function verifyOpeningCountsExcluded({sql,ownerClient,foreignClient,anonymousClient,page}) {
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
  assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
  assert.equal(process.env.API_URL,"http://127.0.0.1:54321");
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,"http://127.0.0.1:54321");
  assert.equal(process.env.DB_URL,"postgresql://postgres:postgres@127.0.0.1:54322/postgres");
  assert.equal(sql("select to_regprocedure('"+signature+"') is null"),"t");
  assert.equal(sql("select status from private.businesses where id='"+d+"'"),"active");
  const session=await ownerClient.auth.getUser();
  assert.ifError(session.error);
  const actor=session.data.user?.id;
  assert.match(actor,/^[0-9a-f-]{36}$/);
  const countRows=" from private.business_empty_crate_counts c where c.business_id='"+d+"'";
  const lines=" from private.business_physical_opening_lines l where l.business_id='"+d+"'";
  const snapshots=()=>sql("select jsonb_build_array("+
     "(select jsonb_agg(to_jsonb(c) order by c.request_id)"+countRows+"),"+
     "(select jsonb_agg(to_jsonb(l) order by l.request_id)"+lines+"),"+
     "(select jsonb_agg(to_jsonb(c) order by c.crate_type_id) from public.empty_crate_stock c where business_id='"+d+"'),"+
     "(select jsonb_agg(to_jsonb(b) order by to_jsonb(b)::text) from public.empty_bottle_stock b where business_id='"+d+"'),"+
     "(select enabled from private.business_crate_count_gate where singleton))");
  const before=snapshots();
  const args={p_business_id:d};
  const newPage=await page.context().newPage();
  const reader=readFileSync(new URL("../../docs/release-evidence/candidate-owner-empty-crate-count-activity.sql",import.meta.url),"utf8");
  assert.equal(reader.split(originalProjectionAnchor+exclusion).length,2);
  const oldReader=reader.replace(originalProjectionAnchor+exclusion,originalProjectionAnchor);
  const fixture=await ownerClient.from("crate_types").select("id").eq("id",crate).eq("business_id",d).single();
  assert.ifError(fixture.error);
  try {
    // Seed ledger evidence only; never call a count writer or change stock.
    // Both rows have identical dates and amounts. Only the opening writer's
    // atomic marker identifies which row is an opening count.
    sql("begin; "+
      "insert into private.business_empty_crate_counts "+
      "(business_id,request_id,actor_id,crate_type_id,expected_quantity,previous_quantity,new_quantity,business_date,created_at) "+
      "select '"+d+"',r,'"+actor+"','"+crate+"',0,0,4,'"+originalDay+"','"+born+"' "+
      "from unnest(array['"+ordinary+"','"+opening+"']::uuid[]) r; "+
      "insert into private.business_physical_opening_lines "+
      "(business_id,request_id,actor_id,kind,resource_key,request_payload,result,business_date,created_at) "+
      "values ('"+d+"','"+opening+"','"+actor+"','crate','"+crate+"',"+
      "jsonb_build_object('quantity',4,'date','"+originalDay+"'),"+
      "jsonb_build_object('requestId','"+opening+"','crateTypeId','"+crate+"','previous',0,'quantity',4), '"+
      originalDay+"','"+born+"'); commit;");
    const seeded=snapshots();
    sql(oldReader);
    sql("notify pgrst, 'reload schema'");
    let old;
    for(let i=0;i<30;i++){
      old=await ownerClient.rpc(rpc,args);
      if(!old.error)break;
      assert.equal(old.error.code,"PGRST202");
      await delay(350);
    }
    assert.ifError(old?.error);
    const oldEvents=old.data.events;
    assert.equal(oldEvents.find(row=>row.requestId===opening)?.kind,"ordinary_crate_count",
      "Unpatched #403 must reproduce the historically mislabelled opening count");
    assert.ok(oldEvents.some(row=>row.requestId===ordinary));
    assert.equal(snapshots(),seeded);

    // Same callable, actor, scope, database and ledger; no permission or
    // routing changes between the red and green projection.
    sql(reader.replace("create function public."+rpc,"create or replace function public."+rpc));
    const fixed=await ownerClient.rpc(rpc,args);
    assert.ifError(fixed.error);
    assert.equal(fixed.data.events.some(row=>row.requestId===opening),false,"Tagged opening count escaped the exclusion");
    const history=fixed.data.events.find(row=>row.requestId===ordinary);
    assert.equal(history?.businessDate,originalDay);
    assert.equal(history?.previous,0);
    assert.equal(history?.quantity,4);
    assert.equal(history?.difference,4);
    assert.equal(history?.crateTypeId,crate);
    assert.equal(Object.hasOwn(history,"reservedPacking"),false);
    assert.equal(Object.hasOwn(history,"totalPhysical"),false);
    const foreign=await foreignClient.rpc(rpc,args);
    assert.equal(foreign.error?.code,"42501");
    const anon=await anonymousClient.rpc(rpc,args);
    assert.ok(["42501","PGRST202"].includes(anon.error?.code));
    assert.equal((await newPage.goto("http://127.0.0.1:3000/businesses/"+d+"/stock/empties")).status(),200);
    await newPage.getByRole("heading",{name:"Empty crates",exact:true}).waitFor();
    assert.equal(await newPage.getByRole("link",{name:"Count history",exact:true}).count(),0);
    assert.equal(snapshots(),seeded,"Signed Activity/Empties reads changed counts, openings, stock, or gate");
    console.log("PASS: actual signed Count Activity mislabeled the tagged opening in the old reader; the fixed reader excludes it while preserving the identical dated ordinary count, gate and stock.");
  } finally {
    await newPage.close();
    sql("begin; drop function if exists "+signature+"; "+
      "delete from private.business_physical_opening_lines where business_id='"+d+"' and request_id='"+opening+"'; "+
      "delete from private.business_empty_crate_counts where business_id='"+d+"' and request_id in ('"+opening+"','"+ordinary+"'); commit;");
    sql("notify pgrst, 'reload schema'");
  }
  assert.equal(snapshots(),before,"Count Activity fixture did not return to the original state");
}
