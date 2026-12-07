// Real installed paused-checkout candidate rehearsal, never a migration.
import fs from "node:fs";
import assert from "node:assert/strict";
import pg from "pg";
import { wireSingleReturnForRehearsal } from "../docs/release-evidence/attach-single-return-to-writer.mjs";
const local="postgresql://postgres:postgres@127.0.0.1:54322/postgres";
if(process.env.GITHUB_ACTIONS!=="true" || process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY!=="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY" || process.env.DB_URL!==local)
 throw new Error("Only the disposable GitHub Actions database may run this rehearsal");
const [mode,...extra]=process.argv.slice(2);
assert.ok(extra.length===0 && (mode===undefined || mode==="--prepare-browser" || mode==="--verify-browser-fixture" || mode==="--rollback-writer"),"Unknown rehearsal mode");
const prepareBrowser=mode==="--prepare-browser" || mode==="--verify-browser-fixture";
if(prepareBrowser){
 assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
 assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,"http://127.0.0.1:54321");
}
const db=new pg.Client({connectionString:local});
await db.connect();
const row=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
const d="a7300000-0000-4000-9000-000000000001", u="a7300000-0000-4000-8000-000000000002";
const a="a7300000-0000-4000-9000-000000000041", b="a7300000-0000-4000-9000-000000000042";
const ac="a7300000-0000-4000-9000-000000000031", bc="a7300000-0000-4000-9000-000000000032";
const incoming="a7300000-0000-4000-9000-000000000088", catalog="a7300000-0000-4000-9000-000000000089",
owedCatalog="a7300000-0000-4000-9000-000000000090", customer="a7300000-0000-4000-9000-000000000051",
request="a7300000-0000-4000-9000-000000000490";
const setup=async(file)=>db.query(fs.readFileSync("docs/release-evidence/"+file,"utf8"));
const definition=async(sig)=>(await row("select pg_get_functiondef($1::regprocedure) source",[sig])).source;
const once=(source,from,to)=>{assert.equal(source.split(from).length,2,"Installed function anchor changed: "+from);return source.replace(from,()=>to);};
try{
 await db.query("begin");
 const saleCountBefore=prepareBrowser
  ? (await row("select count(*)::int as count from public.sales where business_id=$1",[d])).count
  : null;
 for(const f of ["shared-return-bottle-identity.sql","complete-return-atomic-candidate.sql","candidate-owner-checkout-complete-return-options.sql"]) await setup(f);
 const {pins}=await row(`select jsonb_build_object(
   'writer',md5(pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure)),
   'guard',md5(pg_get_functiondef('private.scope_legacy_operational_write()'::regprocedure)),
   'recovery',md5(pg_get_functiondef('public.check_business_deposit_sale_request(uuid,uuid,boolean)'::regprocedure))
 ) pins`);
 console.log("Disposable pre-install function fingerprints: "+JSON.stringify(pins));
 const writer=await definition("private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)");
 // Function text from pg_get_functiondef has no SQL statement terminator.
 const transformed=wireSingleReturnForRehearsal(writer.trimEnd()+";");
 assert.match(transformed,/tenant_checkout_previous_balance_attempts/);
 assert.match(transformed,/post_single_complete_checkout_return/);
 assert.match(transformed,/lock_full_checkout_pilot/);
 await db.query(transformed);
 let guard=await definition("private.scope_legacy_operational_write()");
 for(const [table,kind,field] of [["sale_empty_crate_returns","crate","crate_type_id"],["sale_empty_bottle_returns","bottle","bottle_type"]]){
  const anchor="elsif tg_table_name='"+table+"' and tg_op='INSERT' then";
  guard=once(guard,anchor,anchor+"\n      if private.complete_checkout_return_proves(new.business_id,new.sale_id,'"+kind+"',new."+field+"::text,new.quantity) then return new; end if;");
 }
 await db.query(guard);
 // Extend the existing authenticated recovery response; do not add a public
 // sale lookup. Keys and audit IDs are not included even in the owner payload.
 const check=await definition("public.check_business_deposit_sale_request(uuid,uuid,boolean)");
 const checkoutTail="'owing',sale.total_amount-sale.paid_amount,'deposit',deposit,'account',sale.account_receipt);";
 await db.query(once(check,checkoutTail,checkoutTail.slice(0,-1)+` || coalesce((
   select jsonb_build_object('completeReturn',jsonb_build_object(
     'version',p.proof->'version',
     'receivedCrate',(p.proof->'receivedCrate')-'id',
     'receivedBottles',(select jsonb_agg(jsonb_build_object(
        'name',x.value->'name','quantity',x.value->'quantity','stockKey',x.ordinality::text) order by x.ordinality)
       from jsonb_array_elements(p.proof->'receivedBottles') with ordinality x),
     'settled',(p.proof->'settled')-'sealedLine'))
   from private.checkout_complete_return_proofs p
   where (p.business_id,p.sale_id,p.request_id)=(sale.business_id,sale.id,p_request_id)
 ),'{}'::jsonb);`));
 // This transaction is disposable. The older seed preserves a paused
 // selected depot for recovery evidence; unselect it before checking a
 // clean paused package, then exercise the same probe against bad state.
 const preselected=await row("select business_id,enabled from private.full_checkout_pilot where singleton");
 assert.equal(preselected.enabled,false,"install rehearsal cannot start with sales enabled");
 await db.query("update private.full_checkout_pilot set business_id=null where singleton and not enabled");
 const wrappedProbe=fs.readFileSync("docs/release-evidence/verify-paused-complete-checkout-install.sql","utf8");
 const pauseProbe=once(once(wrappedProbe,"begin isolation level repeatable read read only;",""),"rollback;","");
 await db.query(pauseProbe);
 await db.query("savepoint paused_install_rejects_selected_depot");
 try{
   await db.query("update private.full_checkout_pilot set business_id=$1 where singleton",[d]);
   await assert.rejects(db.query(pauseProbe),e=>e.message.includes("pilot is selected or enabled"));
 }finally{
   await db.query("rollback to savepoint paused_install_rejects_selected_depot");
   await db.query("release savepoint paused_install_rejects_selected_depot");
 }
 await db.query(pauseProbe);
 console.log("PASS: paused install keeps all sales off and rejects a selected pilot without exposing proof writes.");
 // Seed a synthetic third return crate and verified catalogue packaging in this
 // disposable database only. Re-enable actual stock guards before any test sale.
 await db.query("alter table public.crate_types disable trigger legacy_scope_business_write; alter table public.products disable trigger legacy_scope_business_write");
 await db.query("insert into public.crate_types(id,business_id,name,empty_family,pocket_count) values($1,$2,'Rehearsal 20-pocket crate','NBL',20)",[incoming,d]);
 await db.query("insert into public.product_catalogue(id,name,manufacturer) values ($1,'Rehearsal return only','NB'),($2,'Rehearsal Goldberg reference','NB')",[catalog,owedCatalog]);
 const {version}=await row("insert into private.crate_reference_releases(version) select coalesce(max(version),0)+1 from private.crate_reference_releases returning version");
 await db.query("insert into private.crate_reference_types(version,code,brewery,label,pockets) values($1,'ci-offered20','NB','Rehearsal offered',20),($1,'ci-wanted12','NB','Rehearsal wanted',12)",[version]);
 await db.query("insert into private.crate_reference_drinks(version,catalogue_id,crate_code,bottle_group,exchange_group) values ($1,$2,'ci-offered20','ci-offered','ci-offered'),($1,$3,'ci-wanted12','ci-wanted','ci-wanted')",[version,catalog,owedCatalog]);
 await db.query("insert into private.crate_reference_exchanges(version,brought_set,wanted_set) values($1,'ci-offered','ci-wanted')",[version]);
 await db.query("delete from private.depot_crate_reference_links where business_id=$1 and crate_type_id in ($2,$3)",[d,incoming,bc]);
 await db.query("insert into private.depot_crate_reference_links(business_id,crate_type_id,version,crate_code) values($1,$2,$4,'ci-offered20'),($1,$3,$4,'ci-wanted12')",[d,incoming,bc,version]);
 // The deterministic seed's price has not changed. Do not create a fake
 // legacy shop price-history event by attaching a synthetic catalogue row.
 await db.query("alter table public.products disable trigger record_product_selling_price");
 await db.query("update public.products set catalogue_product_id=$1 where id=$2 and business_id=$3",[owedCatalog,b,d]);
 await db.query("alter table public.products enable trigger record_product_selling_price");
 await db.query("delete from private.depot_drink_reference_links where business_id=$1 and product_id=$2",[d,b]);
 await db.query("insert into private.depot_drink_reference_links(business_id,product_id,version,catalogue_id) values($1,$2,$3,$4)",[d,b,version,owedCatalog]);
 await db.query("alter table public.crate_types enable trigger legacy_scope_business_write; alter table public.products enable trigger legacy_scope_business_write");
 await db.query("select set_config('request.jwt.claim.sub',$1,true)",[u]);
 await db.query("update private.full_checkout_pilot set business_id=$1,enabled=true where singleton",[d]);
 const {grantAuth,grantAnon}=await row(`select
   has_function_privilege('authenticated','public.owner_checkout_complete_return_options(uuid,uuid[])','EXECUTE') as "grantAuth",
   has_function_privilege('anon','public.owner_checkout_complete_return_options(uuid,uuid[])','EXECUTE') as "grantAnon"`);
 assert.deepEqual([grantAuth,grantAnon],[true,false]);
 const optionsFor=async (business,drinks)=>(await row("select public.owner_checkout_complete_return_options($1,$2) result",[business,drinks])).result;
 const quote=await optionsFor(d,[a,b]);
 assert.equal(quote.businessId,d);
 assert.equal(quote.version,version);
 assert.equal(quote.options.length,1);
 assert.deepEqual(quote.options.map(x=>[x.owedProductId,x.offeredCatalogueId,x.crateTypeId,x.incomingPockets,x.outgoingPockets,x.incomingStockKeys]),[
   [b,catalog,incoming,20,12,["catalogue-bottle:"+catalog]],
 ]);
 async function expectOptionsDenied(business){
   await db.query("savepoint options_must_be_denied");
   try{await assert.rejects(optionsFor(business,[b]),e=>e.code==="42501");}
   finally{await db.query("rollback to savepoint options_must_be_denied"); await db.query("release savepoint options_must_be_denied");}
 }
 await expectOptionsDenied("a7300000-0000-4000-9000-000000000002");
 await db.query("select set_config('request.jwt.claim.sub',$1,true)",["a7300000-0000-4000-8000-000000000003"]);
 await expectOptionsDenied(d);
 await db.query("select set_config('request.jwt.claim.sub',$1,true)",[u]);
 console.log("PASS: checkout option reads exactly one published swap for its scoped owner only.");
 const {balance}=await row("select public.owner_checkout_previous_balance($1,$2) balance",[d,customer]);
 assert.ok(Number(balance)>=300);
 const {terms}=await row("select private.owner_depot_deposit_terms($1) terms",[d]);
 const updated=await row("select private.save_owner_depot_deposit_terms($1,$2,150,$3) terms",
  [d,terms.revision,JSON.stringify([{crateTypeId:ac,completeAmount:6000,crateOnlyAmount:1000}])]);
 const rev=updated.terms.revision;
 const makeLine=async(id,crate,price,pack,key)=>{
  const {stock}=await row("select total_bottles stock from public.stock where business_id=$1 and product_id=$2",[d,id]);
  return {productId:id,quantity:{crates:1,fraction:0,bottles:0},expected:{full:price,half:price/2,quarter:price/4,bottle:500,size:pack,crate,returnable:true,bottleType:key,stock},cratesTaken:1,returnedCrates:0,returnedBottles:0};
 };
 const short=await makeLine(a,ac,8000,20,"A return bottle");
 const swap=await makeLine(b,bc,6000,12,"B return bottle");
 Object.assign(swap,{returnedCrates:1,returnedBottles:12,completeReturnSet:{version,owedProductId:b,offeredCatalogueId:catalog,crateTypeId:incoming,bottles:Array(20).fill(catalog)}});
 if(prepareBrowser){
  // The browser must be the first writer. Verify the setup rather than
  // posting a synthetic sale through the RPC ahead of it.
  const {priorProofs}=await row('select count(*)::int as "priorProofs" from private.checkout_complete_return_proofs where business_id=$1',[d]);
  assert.equal(priorProofs,0,"Browser fixture already contains a verified swap");
  for(const line of [short,swap]){
   assert.ok(line.expected.stock>=line.expected.size,"Not enough fixture stock for a whole crate");
  }
  assert.equal(Number(updated.terms.revision)>=1,true,"Missing deposit terms revision");
  assert.equal(await row("select id from public.products where business_id=$1 and catalogue_product_id=$2",[d,catalog]),undefined,"Return-only bottle is in the sale catalogue");
  assert.equal((await row("select count(*)::int as count from public.sales where business_id=$1",[d])).count,saleCountBefore,"Browser fixture unexpectedly changed the sales ledger");
  // Let the original checkout rehearsal control when sale writes open.
  await db.query("update private.full_checkout_pilot set enabled=false where singleton");
  await expectOptionsDenied(d);
  await db.query(mode==="--verify-browser-fixture"?"rollback":"commit");
  console.log("PASS: disposable browser fixture has two drinks, a full swap and deposit terms without posting a sale.");
 }else{
 const args=[d,request,customer,14000,"mixed",JSON.stringify([short,swap]),"[]","[]",balance,300,"pos",
  JSON.stringify([{method:"cash",amount:8500},{method:"transfer",amount:5500}]),rev,6000,"transfer"];
 const pay=async()=>(await row("select public.save_business_sale_with_previous_balance($1,$2,$3,current_date,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) receipt",args)).receipt;
 const saved=await pay();
 assert.equal(saved.total,14000); assert.equal(saved.paid,14000); assert.equal(saved.deposit.amount,6000); assert.equal(saved.account.paidOld,300);
 assert.deepEqual(await pay(),saved);
 const proof=(await row("select proof from private.checkout_complete_return_proofs where business_id=$1 and sale_id=$2",[d,saved.id])).proof;
 assert.equal(proof.receivedCrate.quantity,1); assert.equal(proof.receivedBottles[0].quantity,20); assert.equal(proof.settled.bottles,12);
 assert.equal((await row("select quantity from public.empty_crate_stock where business_id=$1 and crate_type_id=$2",[d,incoming])).quantity,1);
 assert.equal((await row("select quantity from public.empty_bottle_stock where business_id=$1 and bottle_type=$2",[d,"catalogue-bottle:"+catalog])).quantity,20);
 assert.equal((await row("select count(*)::int count from public.products where business_id=$1 and catalogue_product_id=$2",[d,catalog])).count,0);
 await db.query("update private.full_checkout_pilot set enabled=false where singleton");
  await expectOptionsDenied(d);
 const recovered=(await row("select public.check_business_deposit_sale_request($1,$2) receipt",[d,request])).receipt;
 assert.equal(recovered.status,"saved"); assert.equal(recovered.deposit.amount,6000);
 assert.equal(recovered.completeReturn.receivedCrate.pockets,20);
 assert.equal(recovered.completeReturn.receivedBottles[0].quantity,20);
 assert.equal(recovered.completeReturn.settled.bottles,12);
 assert.ok(!JSON.stringify(recovered.completeReturn).includes(catalog),"The owner response leaked a catalogue UUID");
 const token=(await row("select verification_token from public.sales where business_id=$1 and id=$2",[d,saved.id])).verification_token;
 const publicReceipt=(await row("select public.verify_receipt($1) receipt",[token])).receipt;
 assert.equal(Object.hasOwn(publicReceipt,"completeReturn"),false);
 await db.query(mode==="--rollback-writer"?"rollback":"commit");
 console.log("PASS: installed disposable checkout combined split payments, prior balance, a separate deposit and a full swap; exact replay did not add stock");
 }
} catch(error){
 await db.query("rollback").catch(()=>{});
 console.error(error.message,error.code,error.detail,error.where);
 throw error;
} finally {await db.end();}
