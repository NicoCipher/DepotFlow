import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const app="http://127.0.0.1:3000", api="http://127.0.0.1:54321";
const db="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const depot="a7300000-0000-4000-9000-000000000002";
const receipt="b0050000-0000-4000-9000-000000000001";
const pending="b0050000-0000-4000-9000-000000000002";
const history=app+"/businesses/"+depot+"/records/purchases";
const fields=["public.stock","public.empty_crate_stock","public.empty_bottle_stock","public.stock_movements","private.stock_deliveries","private.stock_delivery_attempts"];
const statusCheck = page => page.getByRole("heading",{name:"Purchase receipt",exact:true});

export async function verifySavedPurchaseReceiptBrowser({page,outsider,sql,ownerClient}) {
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
  assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
  assert.equal(process.env.DEPOTFLOW_PURCHASE_RECEIPT_LINKS,"1");
  assert.equal(process.env.DB_URL,db);
  assert.equal(process.env.API_URL,api);
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,api);
  for (const file of [
    "docs/release-evidence/candidate-owner-purchase-receipt.sql",
    "supabase/tests/business-browser/verify-owner-purchase-receipt.sql",
  ]) execFileSync("psql",[db,"-X","-q","-v","ON_ERROR_STOP=1","-f",file],{stdio:"inherit"});
  const snapshot=()=>fields.map(table=>sql("select md5(coalesce(string_agg(to_jsonb(t)::text,',' order by to_jsonb(t)::text),'')) from "+table+" t"));
  const unchanged=snapshot();
  let found;
  for(let i=0;i<15;i++){
    found=await ownerClient.rpc("owner_purchase_receipt",{p_business_id:depot,p_request_id:receipt});
    if(!found.error)break;
    await delay(300);
  }
  assert.ifError(found?.error);
  assert.equal(found?.data?.receipt?.id,receipt);
  assert.equal(found?.data?.receipt?.lines?.[0]?.looseBottles,6);
  assert.equal(found?.data?.receipt?.lines?.[0]?.extraCratesOut,1);
  assert.equal(found?.data?.receipt?.lines?.[0]?.emptyBottlesOut,5);
  assert.equal((await page.goto(history)).status(),200);
  const oldRef=page.locator("details").filter({hasText:receipt});
  assert.equal(await oldRef.count(),0,"Old receipt should not be in first 30");
  await page.getByRole("button",{name:"Filter",exact:true}).waitFor();
  await page.getByLabel("Purchase date",{exact:true}).fill("2026-12-01");
  await Promise.all([page.waitForURL(history+"?day=2026-12-01"),page.getByRole("button",{name:"Filter",exact:true}).click()]);
  await oldRef.locator("summary").click();
  await oldRef.getByRole("link",{name:"Open receipt",exact:true}).click();
  await page.waitForURL(history+"/"+receipt+"?day=2026-12-01");
  await statusCheck(page).waitFor();
  await page.getByText(/½ crate/).waitFor();
  await page.getByText("1 extra empty crate + 5 loose empties out",{exact:true}).waitFor();
  const receiptCard=page.locator("details").filter({has:page.getByRole("list",{name:"Purchase receipt",exact:true})});
  assert.equal(await receiptCard.getAttribute("open"),"");
  await page.reload();
  await statusCheck(page).waitFor();
  await page.getByRole("link",{name:"Purchases",exact:true}).click();
  await page.waitForURL(history+"?day=2026-12-01");
  const pendingResponse=await page.goto(history+"/"+pending);
  const strangerResponse=await outsider.goto(history+"/"+receipt);
  // Streaming Not Found is permitted to return 200; the receipt content and
  // saved reference must not appear either way.
  for(const [p,response] of [[page,pendingResponse],[outsider,strangerResponse]]){
    assert.ok([200,404].includes(response?.status()));
    assert.equal(await statusCheck(p).count(),0);
    assert.equal(await p.getByText("Reference: "+receipt,{exact:true}).count(),0);
  }
  assert.deepEqual(snapshot(),unchanged,"Reading saved receipts changed purchase or physical inventory data");
  console.log("PASS: signed mobile found an older half-crate receipt by date, opened and reloaded it; pending/other owner unavailable and ledgers unchanged.");
}
