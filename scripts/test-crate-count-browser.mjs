import assert from "node:assert/strict";

const APP = "http://127.0.0.1:3000";
const DEPOT = "a7300000-0000-4000-9000-000000000001";
const CRATE = "a7310000-0000-4000-9000-000000000041";
const PATH = `/businesses/${DEPOT}/stock/empties`;
const URL = APP + PATH + "?rehearseCount=1";

export async function verifyCrateCountBrowser({page, otherPage, sql}) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.DB_URL, "postgresql://postgres:postgres@127.0.0.1:54322/postgres");
  assert.equal(process.env.API_URL, "http://127.0.0.1:54321");
  assert.equal(process.env.DEPOTFLOW_CRATE_COUNT_E2E, "I_VERIFY_SYNTHETIC_CRATE_COUNT_ONLY");
  assert.match(process.env.DEPOTFLOW_CRATE_COUNT_E2E_OWNER, /^[0-9a-f-]{36}$/);
  const fixtureCrate = sql(`select business_id from public.crate_types where id='${CRATE}'`);
  assert.equal(fixtureCrate, "", "Crate-count fixture identity must be unused");
  sql(`begin;
    alter table public.crate_types disable trigger legacy_scope_business_write;
    insert into public.crate_types(id,name,empty_family,pocket_count,business_id)
      values('${CRATE}','Count rehearsal crate','NBL',12,'${DEPOT}');
    alter table public.crate_types enable trigger legacy_scope_business_write;
    update private.business_crate_count_gate set enabled=true where singleton;
    commit;`);
  const snapshot = () => sql(`select concat_ws('|',
    coalesce((select quantity from public.empty_crate_stock where business_id='${DEPOT}' and crate_type_id='${CRATE}'),0),
    (select count(*) from private.business_empty_crate_counts where business_id='${DEPOT}' and crate_type_id='${CRATE}'),
    (select count(*) from private.business_empty_crate_count_fences where business_id='${DEPOT}'))`);
  assert.equal(snapshot(), "0|0|0");
  assert.equal((await otherPage.goto(URL)).status(),404);
  assert.equal((await page.goto(URL)).status(),200);
  await page.getByRole("heading",{name:"Count empty crates",exact:true}).waitFor();
  const review = async quantity => {
    await page.getByLabel("Crates counted",{exact:true}).fill(String(quantity));
    await page.getByRole("button",{name:"Review count",exact:true}).click();
  };
  const dropOneSave = async (commit, qty) => {
    let dropped = false;
    const match = url => url.pathname === PATH;
    const handle = async intercepted => {
      const request = intercepted.request();
      if(dropped || request.method() !== "POST" || !request.headers()["next-action"])
        return intercepted.continue();
      dropped = true;
      if(commit) assert.equal((await intercepted.fetch({maxRetries:0})).status(),200);
      await intercepted.abort();
    };
    await page.route(match, handle);
    try {
      await review(qty);
      await page.getByRole("button",{name:"Save count",exact:true}).click();
      await page.getByRole("button",{name:"Check count",exact:true}).waitFor();
      assert.ok(dropped,"Must exercise a lost server action reply");
    } finally { await page.unroute(match,handle); }
  };
  await dropOneSave(true, 7);
  assert.equal(snapshot(),"7|1|0");
  await page.reload();
  await page.getByRole("button",{name:"Check count",exact:true}).click();
  await page.getByText("Count saved: 7 crates · 2026-12-13",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Done",exact:true}).click();
  await page.getByText("Count rehearsal crate · Current count: 7",{exact:true}).waitFor();
  assert.equal(snapshot(),"7|1|0");

  await dropOneSave(false, 9);
  assert.equal(snapshot(),"7|1|0");
  await page.reload();
  await page.getByRole("button",{name:"Check count",exact:true}).click();
  await page.getByText("Still waiting for confirmation. No new count was sent.",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Cancel pending count",exact:true}).click();
  await page.getByText("Pending count cancelled. Stock was not changed.",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Done",exact:true}).click();
  await page.getByRole("button",{name:"Review count",exact:true}).waitFor();
  assert.equal(snapshot(),"7|1|1");
  assert.equal((await page.goto(APP+PATH)).status(),200);
  await page.getByRole("heading",{name:"Add surplus empties",exact:true}).waitFor();
  if(process.env.DEPOTFLOW_EMPTY_CRATE_COUNT_ACTIVITY==="1"){
    const owner=process.env.DEPOTFLOW_CRATE_COUNT_E2E_OWNER;
    const history=APP+PATH+"/count-history";
    sql(`begin;
      update private.business_crate_count_gate set enabled=false where singleton;
      insert into private.business_empty_crate_counts
        (business_id,request_id,actor_id,crate_type_id,expected_quantity,previous_quantity,new_quantity,business_date,created_at)
      select '${DEPOT}',('a7319220-0000-4000-9000-'||lpad(n::text,12,'0'))::uuid,'${owner}','${CRATE}',
        7,7,8,date '2026-12-01','2026-12-14T03:14:00Z'
      from generate_series(1,25) g(n);
      commit;`);
    const readOnlySnapshot=()=>[snapshot(),sql("select enabled from private.business_crate_count_gate where singleton"),
      ...["public.empty_bottle_stock","public.stock_movements"].map(table=>
        sql("select md5(coalesce(string_agg(to_jsonb(t)::text,',' order by to_jsonb(t)::text),'')) from "+table+" t"))
    ];
    const unchanged=readOnlySnapshot();
    assert.equal(unchanged[1],"f","Read test must leave the writer paused");
    await page.getByRole("link",{name:"Count history",exact:true}).click();
    await page.waitForURL(history);
    await page.getByRole("heading",{name:"Crate count history",exact:true}).waitFor();
    await page.getByText(/Crates reserved for carrying orders aren’t included/).waitFor();
    const items=page.getByRole("list",{name:"Recorded crate counts",exact:true}).getByRole("listitem");
    assert.equal(await items.count(),20);
    assert.equal(await items.first().locator("time").getAttribute("datetime"),"2026-12-13");
    await items.first().getByText("Count rehearsal crate",{exact:true}).waitFor();
    const older=page.getByRole("link",{name:"Older counts",exact:true});
    await older.click();
    await page.waitForURL(u=>u.searchParams.has("beforeId"));
    assert.equal(await items.count(),6);
    assert.equal(await items.first().locator("time").getAttribute("datetime"),"2026-12-01");
    assert.equal(await older.count(),0);
    await page.reload();
    await items.first().waitFor();
    assert.equal(await items.count(),6);
    const denied=await otherPage.goto(history);
    assert.ok([404,200].includes(denied?.status()));
    assert.equal(await otherPage.getByRole("list",{name:"Recorded crate counts",exact:true}).count(),0);
    assert.deepEqual(readOnlySnapshot(),unchanged,"Reading dated activity changed stock, fences, gate or count receipts");
    console.log("PASS: signed mobile Count history reads the original dates, pages stable ties and denies another owner while writes are paused.");
  }
  console.log("PASS: signed-in mobile crate count recovers a dropped response once, cancels a noncommit, and preserves surplus view.");
}
