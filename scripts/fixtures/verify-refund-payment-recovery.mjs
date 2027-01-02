import assert from "node:assert/strict";
import {mkdirSync} from "node:fs";
import {join} from "node:path";

// Signed disposable fixture only: the RPC records payment evidence, never moves money.
export async function verifyRefundPaymentRecovery({phone,app,sql,depot,customer,actorId,ownerClient,refundKey,amount,balances,productStock,reauthenticate}) {
  assert.equal(process.env.DEPOTFLOW_TEST_EMPTIES_CHOICES,"synthetic-only");
  assert.equal(app,"http://127.0.0.1:3000");
  for(const id of [depot,customer,actorId,refundKey])assert.match(id,/^[0-9a-f-]{36}$/);
  assert.ok(Number.isSafeInteger(amount)&&amount>0);
  const path=`/businesses/${depot}/customers/${customer}/returns`;
  const key=`depotflow:refund-payment:v1:${actorId}:${depot}:${customer}`;
  assert.match(process.env.RUNNER_TEMP,/^\/home\/runner\/.+/);
  const proofDir=join(process.env.RUNNER_TEMP,"depotflow-refund-recovery-proof");
  mkdirSync(proofDir,{recursive:true});
  async function capture(name){
    assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await phone.screenshot({path:join(proofDir,name+".png")});
  }

  const due=async()=>{const result=await ownerClient.rpc("owner_customer_refunds_due",{p_business_id:depot,p_customer_id:customer});assert.ifError(result.error);return result.data;};
  const initial=(await due()).filter(row=>row.refundKey===refundKey);
  assert.equal(initial.length,1);assert.equal(initial[0].amount,amount);
  const stockBefore=productStock(), balancesBefore=balances();
  const payout=()=>JSON.parse(sql(`select coalesce(json_agg(json_build_object('request',payout_request_id,'amount',amount,'method',method,'reference',transfer_reference,'actor',actor_id)),'[]'::json)
    from private.deposit_refund_payout_receipts where business_id='${depot}' and credit_request_id='${refundKey}'`));
  assert.deepEqual(payout(),[]);
  assert.equal((await phone.goto(app+path)).status(),200);
  const panel=phone.getByRole("region",{name:"Refunds",exact:true});
  await panel.waitFor();
  await panel.getByRole("heading",{name:"Refunds due",exact:true}).waitFor();
  const existing=panel.getByRole("button").filter({hasText:initial[0].drink}).filter({hasText:`₦${amount.toLocaleString("en-NG")}`});
  await existing.waitFor();assert.equal(await existing.count(),1);
  await existing.click();
  const dialog=phone.getByRole("dialog",{name:"Record refund",exact:true});
  await dialog.getByText("Bank transfer",{exact:true}).click();
  assert.equal(await dialog.getByRole("radio",{name:"Bank transfer",exact:true}).isChecked(),true);
  await dialog.getByLabel("Transfer reference").fill("DFREF-TEST-01");
  const isAction=request=>request.method()==="POST"&&Boolean(request.headers()["next-action"])&&new URL(request.url()).pathname===path;
  const match=url=>url.pathname===path;
  let dropped=false,posts=0;
  const count=request=>{if(isAction(request))posts++;};
  const lose=async route=>{
    if(dropped||!isAction(route.request()))return route.continue();
    dropped=true;
    assert.equal((await route.fetch()).status(),200);
    await route.abort();
  };
  phone.on("request",count);
  await phone.route(match,lose);
  try{
    const failed=phone.waitForEvent("requestfailed",{predicate:isAction});
    await dialog.getByRole("button",{name:"Mark as paid",exact:true}).click();
    await failed;
  } finally {await phone.unroute(match,lose);}
  assert.equal(dropped,true);assert.equal(posts,1);
  const committed=payout();assert.equal(committed.length,1);
  assert.deepEqual({...committed[0],request:undefined},{request:undefined,amount,method:"transfer",reference:"DFREF-TEST-01",actor:actorId});
  const saved=await phone.evaluate(key=>JSON.parse(sessionStorage.getItem(key)),key);
  assert.equal(saved.command.requestId,committed[0].request);
  assert.equal(saved.command.refundKey,refundKey);assert.equal(saved.selection.amount,amount);
  assert.equal((await due()).some(row=>row.refundKey===refundKey),false);
  // Same tab, genuine signed owner reauthentication. No automatic retry.
  await phone.context().clearCookies();
  await phone.goto(app+path);
  assert.equal(new URL(phone.url()).pathname,"/sign-in");
  await reauthenticate(phone);
  await phone.goto(app+path);
  const recovered=phone.getByRole("region",{name:"Refunds",exact:true});
  await recovered.getByRole("button",{name:"Check refund record",exact:true}).waitFor();
  await recovered.getByRole("heading",{name:"Refund record",exact:true}).waitFor();
  assert.equal(await recovered.getByRole("button",{name:"Mark as paid",exact:true}).count(),0);
  assert.equal(posts,1);
  await capture("01-refund-check-after-sign-in");
  await recovered.getByRole("button",{name:"Check refund record",exact:true}).click();
  const check=phone.getByRole("dialog");
  await check.getByText(`₦${amount.toLocaleString("en-NG")}`,{exact:true}).waitFor();
  await check.getByText("Refund amount",{exact:true}).waitFor();
  await check.getByRole("button",{name:"Check payment record",exact:true}).click();
  await check.getByText("Refund paid",{exact:true}).waitFor();
  await check.getByText("Paid by bank transfer.",{exact:true}).waitFor();
  assert.equal(posts,2);
  await capture("02-original-refund-confirmed");
  assert.deepEqual(payout(),committed);
  assert.equal(await phone.evaluate(key=>sessionStorage.getItem(key),key),null);
  assert.equal(productStock(),stockBefore);assert.deepEqual(balances(),balancesBefore);
  await check.getByRole("button",{name:"Done",exact:true}).click();
  await phone.reload();
  assert.equal((await due()).some(row=>row.refundKey===refundKey),false);
  assert.deepEqual(payout(),committed);
  assert.equal(posts,2);
  phone.off("request",count);
  console.log("PASS: signed refund lost-response recovery after reauthentication, one original payout receipt and no duplicate.");
}
