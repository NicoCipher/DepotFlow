// Disposable native PostgreSQL only. Called after installing the paused package
// in an isolated temporary cluster. Do not call against an existing database.
import assert from "node:assert/strict";
import fs from "node:fs";
import {setTimeout as delay} from "node:timers/promises";

export async function verifyExtraEmptyConcurrency({owner, controller, reader}) {
  const all=fs.readFileSync("supabase/tests/business-browser/verify_checkout_older_empty_balances.sql","utf8");
  assert.match(all,/\nrollback;\s*$/);
  await owner.query(all.replace(/\nrollback;\s*$/,"\ncommit;"));
  const depot="aac00000-0000-4000-8000-000000000011";
  const actor="aac00000-0000-4000-8000-000000000001";
  const crate="aac00000-0000-4000-8000-000000000032";
  const product="aac00000-0000-4000-8000-000000000043";
  const key=(tail)=>"aac00000-0000-4000-8000-"+tail.padStart(12,"0");
  const [[ownerPid],[controllerPid]]=await Promise.all([owner,controller].map(async c=>(await c.query("select pg_backend_pid() id")).rows.map(x=>x.id)));
  await controller.query("set statement_timeout='6s'");
  await reader.query("select set_config('request.jwt.claim.sub',$1,false)",[actor]);
  function queryFor(customer,request,terms) {
    return [
      `select pg_temp.compose_extra_return_checkout($1,$2,$3,(now() at time zone 'Africa/Lagos')::date,2000,
         (select jsonb_build_array(jsonb_build_object('productId',p.id,
          'quantity',jsonb_build_object('crates',0,'fraction',0,'bottles',2),
          'expected',jsonb_build_object('full',p.full_crate_price,'half',p.half_crate_price,
            'quarter',p.quarter_crate_price,'bottle',p.bottle_price,'size',p.bottles_per_crate,
            'crate',p.crate_type_id,'returnable',p.bottles_returnable,'bottleType',p.bottle_type,'stock',s.total_bottles),
          'returnedCrates',0,'returnedBottles',0)) from public.products p join public.stock s
          on s.business_id=p.business_id and s.product_id=p.id where p.business_id=$1 and p.id=$4),
         $5::jsonb, '[{"method":"cash","amount":700},{"method":"transfer","amount":1300}]'::jsonb) r`,
      [depot,customer,request,product,JSON.stringify(terms)]
    ];
  }
  const state=async (customer,req)=>(await reader.query(
   `select (select total_bottles from public.stock where business_id=$1 and product_id=$4) stock,
       (select quantity from public.crate_obligations where business_id=$1 and customer_id=$2 and crate_type_id=$5) old,
       (select count(*)::int from public.sales where business_id=$1 and request_id=$3) sales,
       (select count(*)::int from private.checkout_extra_empty_receipt_lines e join public.sales s
        on e.business_id=s.business_id and e.sale_id=s.id where s.business_id=$1 and s.request_id=$3) lines`,
   [depot,customer,req,product,crate])).rows[0];
  for (const commit of [true,false]) {
   const customer=key(commit?"62":"61"), request=key(commit?"66":"67");
   const held=[{kind:"bottle",type:"Synthetic Goldberg",quantity:2,disposition:"hold"}];
   const credits=commit ? [{kind:"crate",type:crate,quantity:1,expectedOutstanding:1}] : [];
   if (!commit) held.push({kind:"crate",type:crate,quantity:1,disposition:"unallocated"});
   const call=queryFor(customer,request,{currentReturns:{crates:[],bottles:[]},held,credits});
   const before=await state(customer,request);
   assert.equal(before.sales,0);
   await controller.query("update private.full_checkout_pilot set enabled=true where singleton");
   await owner.query("begin");
   await owner.query("select set_config('request.jwt.claim.sub',$1,true)",[actor]);
   const result=(await owner.query(...call)).rows[0].r;
   assert.ok(result.id);
   assert.deepEqual(await state(customer,request),before);
   const pause=controller.query("update private.full_checkout_pilot set enabled=false where singleton").then(()=>null,e=>e);
   let observed=false;
   for(let i=0;i<80;i++){
     if((await reader.query("select $1::int=any(pg_blocking_pids($2)) blocked",[ownerPid,controllerPid])).rows[0].blocked){observed=true;break;}
     await delay(20);
   }
   assert.ok(observed,"pause must wait for the in-flight checkout");
   await owner.query(commit?"commit":"rollback");
   assert.equal(await pause,null);
   const after=await state(customer,request);
   assert.deepEqual(after,commit ? {stock:before.stock-2,old:0,sales:1,lines:2} : before);
   const read=(await reader.query("select public.check_business_deposit_sale_request($1,$2,p_close=>false) r",[depot,request])).rows[0].r;
   if(commit) assert.equal(read.saleId,result.id);
   await owner.query("begin");
   await owner.query("select set_config('request.jwt.claim.sub',$1,true)",[actor]);
   await assert.rejects(owner.query(...call),{code:"42501"});
   await owner.query("rollback");
   assert.deepEqual(await state(customer,request),after);
   console.log(commit?"PASS native: pause waited for exact split sale and receipts to commit; recovery stayed read-only; retry blocked":"PASS native: pause waited for rollback; no sale, receipt, stock or earlier balance changes escaped");
  }

  const composer=all.match(/create function pg_temp\.compose_extra_return_checkout\([\s\S]*?\$compose\$;/)[0];
  await controller.query(composer);
  await controller.query("select set_config('request.jwt.claim.sub',$1,false)",[actor]);
  for(const commitFirst of [true,false]){
   const customer=key("61"),request=key(commitFirst?"71":"72");
   const before=await state(customer,request);
   await controller.query("update private.full_checkout_pilot set enabled=true where singleton");
   const call=queryFor(customer,request,{currentReturns:{crates:[],bottles:[]},
    held:[{kind:"bottle",type:"Synthetic Goldberg",quantity:2,disposition:"hold"}],credits:[]});
   await owner.query("begin");
   await owner.query("select set_config('request.jwt.claim.sub',$1,true)",[actor]);
   const first=(await owner.query(...call)).rows[0].r;
   const second=controller.query(...call).then(r=>({r}),e=>({e}));
   let blocked=false;
   for(let i=0;i<80;i++){
     if((await reader.query("select $1::int=any(pg_blocking_pids($2)) blocked",[ownerPid,controllerPid])).rows[0].blocked){blocked=true;break;}
     await delay(20);
   }
   assert.ok(blocked,"second same-request checkout must wait on the first");
   await owner.query(commitFirst?"commit":"rollback");
   const settled=await second;
   if(settled.e)throw settled.e;
   const actual=settled.r.rows[0].r;
   if(commitFirst)assert.equal(actual.id,first.id);
   else assert.notEqual(actual.id,first.id,"rolled back ID must not be returned");
   const after=await state(customer,request);
   assert.deepEqual(after,{stock:before.stock-2,old:before.old,sales:1,lines:1});
   console.log(commitFirst?"PASS native concurrency: two simultaneous identical attempts committed exactly one split sale and one held disposition":"PASS native concurrency: first split sale rolled back; waiting exact same request committed once without recovering a dead ID");
  }


  for(const commitFirst of [true,false]){
   const customer=key("62"),request1=key(commitFirst?"9101":"9103"),request2=key(commitFirst?"9102":"9104");
   await controller.query("update private.full_checkout_pilot set enabled=true where singleton");
   // Seed exactly one prior-debt crate in the synthetic database, never on a live depot.
   await controller.query("begin; alter table public.crate_obligations disable trigger legacy_scope_business_write");
   assert.equal((await controller.query("update public.crate_obligations set quantity=1 where business_id=$1 and customer_id=$2 and crate_type_id=$3",[depot,customer,crate])).rowCount,1);
   await controller.query("alter table public.crate_obligations enable trigger legacy_scope_business_write; commit");
   await controller.query("begin; alter table public.stock disable trigger legacy_scope_business_write");
   assert.equal((await controller.query("update public.stock set total_bottles=12 where business_id=$1 and product_id=$2",[depot,product])).rowCount,1);
   await controller.query("alter table public.stock enable trigger legacy_scope_business_write; commit");
   const before=await state(customer,request1);
   assert.equal(before.old,1);
   const reviewed={currentReturns:{crates:[],bottles:[]},
    held:[{kind:"bottle",type:"Synthetic Goldberg",quantity:2,disposition:"hold"}],
    credits:[{kind:"crate",type:crate,quantity:1,expectedOutstanding:1}]};
   const call1=queryFor(customer,request1,reviewed), call2=queryFor(customer,request2,reviewed);
   await owner.query("begin");
   await owner.query("select set_config('request.jwt.claim.sub',$1,true)",[actor]);
   assert.ok((await owner.query(...call1)).rows[0].r.id);
   const second=controller.query(...call2).then(r=>({r}),e=>({e}));
   let blocked=false;
   for(let i=0;i<80;i++){
     if((await reader.query("select $1::int=any(pg_blocking_pids($2)) blocked",[ownerPid,controllerPid])).rows[0].blocked){blocked=true;break;}
     await delay(20);
   }
   assert.ok(blocked,"a second distinct request for the same prior credit must wait");
   await owner.query(commitFirst?"commit":"rollback");
   const settled=await second;
   if(commitFirst){
     assert.equal(settled.e?.code,"40001");
     assert.match(settled.e.message,/empties owed changed/);
   } else assert.ok(settled.r?.rows[0].r.id);
   const stuck=commitFirst?request2:request1, valid=commitFirst?request1:request2;
   assert.deepEqual(await state(customer,valid),{stock:before.stock-2,old:0,sales:1,lines:2});
   assert.deepEqual(await state(customer,stuck),{stock:before.stock-2,old:0,sales:0,lines:0});
   assert.equal((await reader.query("select count(*)::int n from private.checkout_extra_empty_request_inputs where business_id=$1 and request_id=$2",[depot,stuck])).rows[0].n,0);
   console.log(commitFirst?"PASS: distinct requests cannot both consume the same earlier NB crate; stale request left no sale, hold, or request row":"PASS: after the first request rolls back, the waiting distinct sale consumes the older NB crate once");
  }

  // Pausing only the extra-return cohort must also wait for a commit and
  // must not turn off the existing ordinary checkout pilot.
  for (const commit of [true,false]) {
    const customer=key("61"), request=key(commit?"9201":"9202");
    const reviewed={currentReturns:{crates:[],bottles:[]},
      held:[{kind:"bottle",type:"Synthetic Goldberg",quantity:1,disposition:"hold"}],credits:[]};
    const call=queryFor(customer,request,reviewed);
    await controller.query("update private.full_checkout_pilot set enabled=true where singleton");
    await controller.query("update private.checkout_extra_empty_pilot set enabled=true where singleton");
    const before=await state(customer,request);
    await owner.query("begin");
    await owner.query("select set_config('request.jwt.claim.sub',$1,true)",[actor]);
    const result=(await owner.query(...call)).rows[0].r;
    const pause=controller.query("update private.checkout_extra_empty_pilot set enabled=false where singleton").then(()=>null,e=>e);
    let observed=false;
    for(let i=0;i<80;i++){
      if((await reader.query("select $1::int=any(pg_blocking_pids($2)) blocked",[ownerPid,controllerPid])).rows[0].blocked){observed=true;break;}
      await delay(20);
    }
    assert.ok(observed,"extra-return pilot pause must wait for checkout");
    await owner.query(commit?"commit":"rollback");
    assert.equal(await pause,null);
    assert.equal((await reader.query("select enabled from private.full_checkout_pilot where singleton")).rows[0].enabled,true);
    const after=await state(customer,request);
    assert.deepEqual(after,commit?{stock:before.stock-2,old:before.old,sales:1,lines:1}:before);
    const proof=(await reader.query("select private.check_checkout_extra_empty_receipt($1,$2,false) r",[depot,request])).rows[0].r;
    if(commit) {
      assert.equal(proof.saleId,result.id);
      assert.deepEqual(proof.extraEmptyDisposition,reviewed.held);
    } else assert.equal(proof.status,"unknown");
    await assert.rejects(controller.query(...call),{code:"42501",message:"Extra-empty checkout is not enrolled"});
    assert.deepEqual(await state(customer,request),after);
    console.log(commit?"PASS: isolated extra-return pause preserves a committed receipt and ordinary checkout":"PASS: isolated pause after rollback leaves no extra checkout state");
  }

}
