import assert from "node:assert/strict";

const APP = "http://127.0.0.1:3000";
const DEPOT = "a7300000-0000-4000-9000-000000000001";
const CRATE = "a7310000-0000-4000-9000-000000000041";
const PATH = `/businesses/${DEPOT}/stock/empties`;
const URL = APP + PATH + "?rehearseCount=1";

export async function verifyOrdinaryCountAlongsidePacking({page, otherPage, sql, businessDate}) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.DB_URL, "postgresql://postgres:postgres@127.0.0.1:54322/postgres");
  assert.equal(process.env.API_URL, "http://127.0.0.1:54321");
  assert.equal(process.env.DEPOTFLOW_CRATE_COUNT_E2E, "I_VERIFY_SYNTHETIC_CRATE_COUNT_ONLY");
  assert.match(process.env.DEPOTFLOW_CRATE_COUNT_E2E_OWNER, /^[0-9a-f-]{36}$/);
  assert.match(businessDate, /^\d{4}-\d{2}-\d{2}$/);
  const fixtureCrate = sql(`select business_id from public.crate_types where id='${CRATE}'`);
  assert.equal(fixtureCrate, "", "Crate-count fixture identity must be unused");
  const initialGate = sql("select enabled from private.business_crate_count_gate where singleton");
  assert.match(initialGate,/^[tf]$/);
  const reserve = () => sql(`select coalesce(jsonb_object_agg(crate_type_id,quantity),'{}'::jsonb)::text from private.packing_bare_crate_stock where business_id='${DEPOT}'`);
  const reservedBefore=reserve();
  assert.notEqual(reservedBefore,"{}", "Packing must already be staged in the same fixture");
  try {
  sql(`begin;
    alter table public.crate_types disable trigger legacy_scope_business_write;
    insert into public.crate_types(id,name,empty_family,pocket_count,business_id)
      values('${CRATE}','Count rehearsal crate','NBL',12,'${DEPOT}');
    alter table public.crate_types enable trigger legacy_scope_business_write;
    update private.business_crate_count_gate set enabled=true where singleton;
    commit;`);
  const existingFences = Number(sql(`select count(*) from private.business_empty_crate_count_fences where business_id='${DEPOT}'`));
  assert.ok(Number.isSafeInteger(existingFences) && existingFences>=0);
  const snapshot = () => sql(`select concat_ws('|',
    coalesce((select quantity from public.empty_crate_stock where business_id='${DEPOT}' and crate_type_id='${CRATE}'),0),
    (select count(*) from private.business_empty_crate_counts where business_id='${DEPOT}' and crate_type_id='${CRATE}'),
    (select count(*) from private.business_empty_crate_count_fences where business_id='${DEPOT}'))`);
  assert.equal(snapshot(), `0|0|${existingFences}`);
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
  assert.equal(snapshot(),`7|1|${existingFences}`);
  await page.reload();
  await page.getByRole("button",{name:"Check count",exact:true}).click();
  await page.getByText(`Count saved: 7 crates · ${businessDate}`,{exact:true}).waitFor();
  await page.getByRole("button",{name:"Done",exact:true}).click();
  await page.getByText("Count rehearsal crate · Current count: 7",{exact:true}).waitFor();
  assert.equal(snapshot(),`7|1|${existingFences}`);

  await dropOneSave(false, 9);
  assert.equal(snapshot(),`7|1|${existingFences}`);
  await page.reload();
  await page.getByRole("button",{name:"Check count",exact:true}).click();
  await page.getByText("Still waiting for confirmation. No new count was sent.",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Cancel pending count",exact:true}).click();
  await page.getByText("Pending count cancelled. Stock was not changed.",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Done",exact:true}).click();
  await page.getByRole("button",{name:"Review count",exact:true}).waitFor();
  assert.equal(snapshot(),`7|1|${existingFences+1}`);
  sql("update private.business_crate_count_gate set enabled="+(initialGate==="t")+" where singleton");
  assert.equal((await page.goto(APP+PATH)).status(),200);
  await page.getByRole("heading",{name:"Empty crates",exact:true}).waitFor();
  await page.getByRole("region",{name:"Complete sets in stock",exact:true}).waitFor();
  const intake=page.getByRole("link",{name:"Record returned crates",exact:true});
  assert.equal(await intake.getAttribute("href"),`/businesses/${DEPOT}/customers?task=receive-empties`);
  assert.equal(await page.getByRole("heading",{name:"Count empty crates",exact:true}).count(),0);
  assert.equal(reserve(),reservedBefore);
  console.log("PASS: same build recovers and cancels ordinary mobile Counts without touching any packing reserve or the surplus route.");
  } finally {
    sql("update private.business_crate_count_gate set enabled="+(initialGate==="t")+" where singleton");
  }
}
