import assert from "node:assert/strict";

export async function verifyRegisteredPackingCount({app,sql,signIn,depot,interrupted,reportDay}) {
  assert.equal(app,"http://127.0.0.1:3000");
  assert.equal(depot,"a7300000-0000-4000-9000-000000000001");
  const type=interrupted.draft.packing.selected[0].crateTypeId;
  assert.match(type,/^[0-9a-f-]{36}$/);
  const snapshot=()=>JSON.parse(sql(`select jsonb_build_object('ordinary',o.quantity,'reserved',p.quantity,'name',t.name,
    'ordinaryRevision',o.packing_count_revision::text,'packingRevision',p.packing_count_revision::text)
    from public.empty_crate_stock o join private.packing_bare_crate_stock p using(business_id,crate_type_id)
    join public.crate_types t on (t.business_id,t.id)=(o.business_id,o.crate_type_id)
    where (o.business_id,o.crate_type_id)=('${depot}','${type}')`));
  const before=snapshot();
  assert.ok(before.name&&before.reserved>=1);
  const counts=()=>sql(`select
    (select count(*) from private.business_empty_crate_counts where business_id='${depot}')||'|'||
    (select count(*) from private.combined_physical_crate_counts where business_id='${depot}')`);
  const initialCounts=counts();
  const url=app+`/businesses/${depot}/stock/count-crates/${type}`;
  const owner=await signIn("rehearsal-owner-a@example.test");
  const other=await signIn("rehearsal-owner-b@example.test");
  try {
    assert.equal((await owner.goto(url)).status(),404,"Unregistered stock preview must not fall back to ordinary Counts");
    sql(`insert into private.packing_count_review_scope(business_id,crate_type_id,enabled) values('${depot}','${type}',true)`);
    assert.equal((await owner.goto(url)).status(),200);
    assert.equal(new URL(owner.url()).search,"");
    const panel=owner.getByRole("region",{name:"Physical crate count",exact:true});
    await panel.getByRole("heading",{name:"Physical crate count",exact:true}).waitFor();
    await panel.getByText(before.name,{exact:false}).first().waitFor();
    assert.equal(await panel.locator("time").getAttribute("datetime"),reportDay());
    const rows=await panel.locator("dt,dd").allTextContents();
    const moneyless=n=>n.toLocaleString("en-NG");
    assert.deepEqual(rows,[
      "Physical crates on hand",moneyless(before.ordinary+before.reserved),
      "Ordinary crate stock",moneyless(before.ordinary),
      "Bare crates set aside for packing",moneyless(before.reserved),
    ]);
    await panel.getByText(/Complete sets \(a crate with all its empty bottles\) are tracked separately/).waitFor();
    assert.equal(await panel.getByRole("button").count(),0);
    assert.equal(await panel.locator("input,form").count(),0);
    assert.equal(await panel.evaluate(el=>el.scrollWidth<=document.documentElement.clientWidth),true);
    assert.equal((await other.goto(url)).status(),404);
    assert.equal(await other.getByRole("region",{name:"Physical crate count",exact:true}).count(),0);
    const wrong=`a7300000-0000-4000-9000-0000000000${type.endsWith("31")?"32":"31"}`;
    assert.equal((await owner.goto(url.replace(type,wrong))).status(),404);
    sql(`update private.packing_count_review_scope set enabled=false where (business_id,crate_type_id)=('${depot}','${type}')`);
    assert.equal((await owner.goto(url)).status(),404);
    assert.equal(await panel.count(),0);
    assert.deepEqual(snapshot(),before);
    assert.equal(counts(),initialCounts);
    console.log("PASS: normal signed mobile Stock Count shows the exact dated crate split, makes no writes, and hides it for another owner, another crate, or a paused scope.");
  } finally {
    sql(`update private.packing_count_review_scope set enabled=false where (business_id,crate_type_id)=('${depot}','${type}')`);
    await Promise.all([owner.context().close(),other.context().close()]);
  }
}
