import assert from "node:assert/strict";

export async function verifyPackingCountScreen({signIn,sql,app,depot,crateTypeId,ownerId,ordinary,packing}) {
  assert.equal(app,"http://127.0.0.1:3000");
  for(const id of [depot,crateTypeId,ownerId]) assert.match(id,/^[0-9a-f-]{36}$/);
  const path=`/businesses/${depot}/stock/empties`;
  const url=`${app}${path}?rehearseCount=1&packingType=${crateTypeId}`;
  const key=`depotflow:depot-crate-count:v1:${depot}:${ownerId}`;
  const scope=`where business_id='${depot}' and crate_type_id='${crateTypeId}'`;
  const read=()=>sql(`select concat_ws('|',
    (select quantity from public.empty_crate_stock ${scope}),
    (select quantity from private.packing_bare_crate_stock ${scope}),
    (select count(*) from private.combined_physical_crate_counts where business_id='${depot}' and review->>0='${crateTypeId}'),
    (select count(*) from private.business_empty_crate_count_fences where business_id='${depot}'))`).split("|").map(Number);
  const saved=()=>sql(`select quantity from public.empty_crate_stock ${scope}`);
  const ownerPage=await signIn("rehearsal-owner-a@example.test");
  const otherPage=await signIn("rehearsal-owner-b@example.test");
  try {
    const start=read();
    const total=ordinary+packing;
    assert.deepEqual(start.slice(0,2),[ordinary,packing]);
    assert.equal((await otherPage.goto(url)).status(),404);
    assert.equal((await ownerPage.goto(url)).status(),200);
    await ownerPage.getByRole("heading",{name:"Count empty crates",exact:true}).waitFor();
    await ownerPage.getByText(new RegExp("Current count: "+total+"$")).waitFor();
    await ownerPage.getByText("Count details",{exact:true}).click();
    await ownerPage.getByText(ordinary+" in stock · "+packing+" set aside for packing",{exact:true}).waitFor();
    if(packing>0) {
      await ownerPage.getByLabel("Crates counted",{exact:true}).fill(String(packing-1));
      await ownerPage.getByText("Count includes the crates set aside for packing.",{exact:true}).waitFor();
      assert.equal(await ownerPage.getByRole("button",{name:"Review count",exact:true}).isDisabled(),true);
    }
    const drop=async(commit,qty)=>{
      const match=address=>address.pathname===path;
      let intercepted=false;
      const handle=async route=>{
        const req=route.request();
        if(intercepted||req.method()!=="POST"||!req.headers()["next-action"]) return route.continue();
        intercepted=true;
        if(commit) assert.equal((await route.fetch({maxRetries:0})).status(),200);
        await route.abort();
      };
      await ownerPage.route(match,handle);
      try {
        await ownerPage.getByLabel("Crates counted",{exact:true}).fill(String(qty));
        await ownerPage.getByRole("button",{name:"Review count",exact:true}).click();
        await ownerPage.getByRole("button",{name:"Save count",exact:true}).click();
        await ownerPage.getByRole("button",{name:"Check count",exact:true}).waitFor();
        assert.ok(intercepted,"the screen must exercise a lost server reply");
        const pending=await ownerPage.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
        assert.equal(pending.version,2); assert.equal(pending.totalPhysical,qty);
        return pending;
      } finally {await ownerPage.unroute(match,handle);}
    };
    const first=await drop(true,total);
    assert.deepEqual(read(),[ordinary,packing,start[2]+1,start[3]]);
    await ownerPage.reload();
    await ownerPage.getByRole("button",{name:"Check count",exact:true}).click();
    await ownerPage.getByText(`Count saved: ${total} crates · ${first.businessDate}`,{exact:true}).waitFor();
    assert.ok(await ownerPage.evaluate(k=>localStorage.getItem(k),key));
    await ownerPage.getByRole("button",{name:"Done",exact:true}).click();
    await ownerPage.getByRole("button",{name:"Review count",exact:true}).waitFor();
    assert.equal(await ownerPage.evaluate(k=>localStorage.getItem(k),key),null);
    assert.deepEqual(read(),[ordinary,packing,start[2]+1,start[3]]);
    await drop(false,total+2);
    await ownerPage.reload();
    await ownerPage.getByRole("button",{name:"Check count",exact:true}).click();
    await ownerPage.getByText("Still waiting for confirmation. No new count was sent.",{exact:true}).waitFor();
    await ownerPage.getByRole("button",{name:"Cancel pending count",exact:true}).click();
    await ownerPage.getByText("Pending count cancelled. Stock was not changed.",{exact:true}).waitFor();
    await ownerPage.getByRole("button",{name:"Done",exact:true}).click();
    await ownerPage.getByRole("button",{name:"Review count",exact:true}).waitFor();
    assert.equal(await ownerPage.evaluate(k=>localStorage.getItem(k),key),null);
    assert.equal(saved(),String(ordinary));
    assert.deepEqual(read(),[ordinary,packing,start[2]+1,start[3]+1]);
    assert.equal((await ownerPage.goto(app+path)).status(),200);
    await ownerPage.getByRole("heading",{name:"Add surplus empties",exact:true}).waitFor();
    console.log("PASS: existing signed mobile Count screen recovers a combined receipt and explicitly cancels a noncommit.");
  } finally { await Promise.all([ownerPage.context().close(),otherPage.context().close()]); }
}
