import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const resolve = createRequire(import.meta.url);
const { PGlite } = await import(process.env.PGLITE_ENTRY || resolve.resolve('@electric-sql/pglite'));
import {previewMixedDepotSubmission} from '../../src/domain/mixed-depot-write-preview.ts';
import {prepareReviewedDepotSaleLines} from '../../src/domain/shared-depot-checkout.ts';
import {reviewMixedRetailWholesaleCheckout} from '../../src/domain/exact-checkout-review.ts';
import {emptySaleDraft, reviewedLine} from '../../src/domain/sale-builder.ts';
import {mixedCartLineRef,putMixedCartLine} from '../../src/domain/mixed-sale-cart.ts';
import {unpackMixedDepotDrafts} from '../../src/domain/mixed-sale-draft-storage.ts';
const app = fileURLToPath(new URL('../..', import.meta.url));
const pg=new PGlite();
await pg.exec(`
create role anon;
create role authenticated;
create role service_role;
create role supabase_auth_admin;
create schema auth;
create table auth.users(
  id uuid primary key, email text, raw_user_meta_data jsonb not null default '{}',
  raw_app_meta_data jsonb not null default '{}', invited_at timestamptz,
  confirmed_at timestamptz, email_confirmed_at timestamptz,
  created_at timestamptz default now(), role text
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create function auth.role() returns text language sql stable as $$
  select nullif(current_setting('request.jwt.claim.role',true),'')
$$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb)
$$;
grant usage on schema auth to authenticated,anon,service_role,supabase_auth_admin;
`);
await pg.exec(readFileSync(app+'/supabase/tests/bootstrap.sql','utf8'));
const dir=app+'/supabase/migrations';
const names=readdirSync(dir).filter(n=>n.endsWith('.sql')).sort();
let n=0;
try {
 for(const name of names) {
  try {
    let sql=readFileSync(dir+'/'+name,'utf8');
    if (name.startsWith('20260929110631')) {
      const anchor='-- Deliberately leave Desperado';
      if (sql.split(anchor).length!==2) throw Error('Fixture catalogue anchor moved');
      sql=sql.replace(anchor,"update public.product_catalogue set id='8c0fed6f-0241-4f32-b8fa-a35b16da2e69' where name='Medium Heineken';\n"+anchor);
    }
    if (name.startsWith('20261018124000')) {
      await pg.exec(readFileSync(app+'/supabase/tests/legacy_creation_pre_cutover_compat.sql','utf8'));
      await pg.exec("update private.legacy_creation_cutover_gate set authorized=true,authorized_at=now() where singleton");
      await pg.exec("BEGIN; SET LOCAL depotflow.legacy_creation_cutover_attempt='confirmed';"+sql);
    } else {
      if (name.startsWith('202610301000')) {
        await pg.exec("revoke select on table public.sale_empty_decisions, public.shop_profile from anon; grant select on table public.sale_empty_decisions, public.shop_profile to authenticated;");
      }
      await pg.exec(sql);
    }
    n++;
  }
  catch(e) {console.error(name,e.code,e.message);process.exitCode=1;break;}
 }
 console.log('Complete exact repository migrations on local fixture:',n,'of',names.length);
 if (n===names.length) {
   for(const name of ["exact-checkout-kobo-quote","exact-sale-line-precision","exact-receipt-rounding","tenant-exact-sale-writer","exact-checkout-pilot-capability","exact-per-line-cutover"]) {
      try {await pg.exec(readFileSync(app+'/docs/release-evidence/candidate-'+name+'.sql','utf8'));console.log('Candidate applied:',name);}
      catch(e){console.error(name,e.code,e.message);process.exitCode=1;break;}
   }
   if(!process.exitCode) {
     const d=(await pg.query("select pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure) as body")).rows[0].body;
     console.log('Exact v4 duplicate guards:',(d.match(/Review duplicate drinks/g)??[]).length,'separate movement loops:',d.includes('insert into public.stock_movements'));
     await pg.exec(readFileSync(app+'/docs/release-evidence/candidate-mixed-mode-stock-preflight.sql','utf8'));
     const patch=readFileSync(app+'/docs/release-evidence/rehearse-mixed-mode-existing-checkout.sql','utf8');
     try {await pg.exec(patch);throw Error('Patch accepted without fixture permission');}
     catch(e){if(!e.message.includes('only on an isolated fixture'))throw e; await pg.exec('rollback');}
     await pg.query("select set_config('depotflow.mixed_sale_rehearsal','disposable-writer-fit-v1',false)");
     await pg.exec(patch);
     const changed=(await pg.query("select pg_get_functiondef('private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)'::regprocedure) as body")).rows[0].body;
     const oldPart=patch.split('$old$')[1], newPart=patch.split('$new$')[1];
     if(changed!==d.replace(oldPart,newPart)) throw Error('Writer diff exceeds exact duplicate check');
     console.log('Code fit verified: only duplicate guard changed; fixture-only preflight wired after existing locked scope.');
     const full=readFileSync(app+'/supabase/tests/business-browser/verify_checkout_recovery_release.sql','utf8');
     let seed=full.split('create function pg_temp.checkout_fixture_sale')[0];
     const requiredDeposit = process.argv[2] === "--required-deposit-held";
     const partial = process.argv[2] === "--one-bottle-owed" || requiredDeposit;
     const partialTender = process.argv[2] === "--partial-tender";
     const staleStock = process.argv[2] === "--stale-stock-held";
     const stalePrice = process.argv[2] === "--stale-price-held";
     const halfCrate = process.argv[2] === "--half-crate-plus-retail";
     if (process.argv.length > 2 && !partial && !partialTender && !staleStock && !stalePrice && !halfCrate)
       throw Error("Use a documented test case or no arguments.");
     if (requiredDeposit) {
       const seedKey = "'A customer','08000000051','a7300000-0000-4000-9000-000000000001',false";
       if (seed.split(seedKey).length !== 2) throw Error("Customer fixture anchor moved");
       seed = seed.replace(seedKey, seedKey.replace(/false$/, "true"));
     }
     if (staleStock) {
       const seedKey = "'a7300000-0000-4000-9000-000000000041',40,'a7300000-0000-4000-9000-000000000001'";
       if (seed.split(seedKey).length !== 2) throw Error("Stock fixture anchor moved");
       seed = seed.replace(seedKey, seedKey.replace(",40,", ",20,"));
     }
     if (stalePrice) {
       const seedKey = "500,true,'NBL','A return crate','A return bottle'";
       if (seed.split(seedKey).length !== 2) throw Error("Price fixture anchor moved");
       seed = seed.replace(seedKey, seedKey.replace(/^500/, "600"));
     }
     await pg.exec(seed+'\ncommit;');
     await pg.exec(`
       update private.business_sales_gate set enabled=true,pilot_business_id='a7300000-0000-4000-9000-000000000001' where singleton;
       update private.exact_checkout_gate set enabled=true,business_id='a7300000-0000-4000-9000-000000000001',price_version='exact-naira10-per-line-v4' where singleton;
     `);
     const depot='a7300000-0000-4000-9000-000000000001', customer='a7300000-0000-4000-9000-000000000051';
     const product='a7300000-0000-4000-9000-000000000041', crate='a7300000-0000-4000-9000-000000000031';
     const owner='a7300000-0000-4000-8000-000000000002', other='a7300000-0000-4000-8000-000000000003';
     const req='a7300000-0000-4000-9000-000000000191';

     const wholesaleBottles = halfCrate ? 10 : 20;
     const wholesalePrice = halfCrate ? 4000 : 8000;
     const soldBottles = wholesaleBottles + 1;
     const returned = partial ? 20 : soldBottles;
     const drink={id:product,name:'A test drink',size:null,image_url:null,bottles_per_crate:20,
       full_crate_price:8000,half_crate_price:4000,quarter_crate_price:2000,bottle_price:500,
       available:40,crate_type_id:crate,crate_type:{name:'Fixture crate',is_legacy:false,
         pocket_count:20,empty_family:'a'},bottles_returnable:true,bottle_type:'A return bottle'};
     const validate=(_p, q)=>({totalBottles:q.crates*20+q.fraction*5+q.bottles,
       lineTotal:q.crates*8000+q.fraction*2000+q.bottles*500});
     const retail={productId:product,priceMode:'retail',confirmedPriceMode:'retail',
       quantity:{crates:0,fraction:0,bottles:1}};
     const wholesale={productId:product,priceMode:'wholesale',confirmedPriceMode:'wholesale',
       quantity:{crates:halfCrate?0:1,fraction:halfCrate?2:0,bottles:0}};

     let cart=putMixedCartLine(putMixedCartLine([],retail,drink,validate),wholesale,drink,validate);
     if (process.env.DEPOTFLOW_MIXED_BROWSER_CAPTURE) {
       if (process.argv.length !== 2) throw Error("Browser capture is for the complete-return fixture only.");
       const scope={kind:"depot",ownerId:"fixture-owner",businessId:"fixture-depot"};
       const capture=unpackMixedDepotDrafts(scope,readFileSync(process.env.DEPOTFLOW_MIXED_BROWSER_CAPTURE,"utf8"));
       const active=capture.status==="loaded" ? capture.state.active : null;
       const captured=active?.draft.lines;
       const expected=[retail,wholesale];
       if (!active||active.saveUncertain||!captured||captured.length!==2||captured.some((line,i)=>{
         const ref=mixedCartLineRef(line), want=expected[i];
         return ref.productId!==product||ref.mode!==want.confirmedPriceMode||
           line.quantity.crates!==want.quantity.crates||line.quantity.fraction!==0||
           line.quantity.bottles!==want.quantity.bottles;
       })) throw Error("Browser capture did not match the exact two fixture lines.");
       cart=captured;
       console.log("Using the exact retail and wholesale lines restored from the browser draft.");
     }
     const draft={...emptySaleDraft,step:'review',lines:cart.map(line=>reviewedLine(line,drink)),
       emptiesV2:{...emptySaleDraft.emptiesV2,mode:'actual',cratesTaken:halfCrate?{}:{[product]:'1'},
         returnedCrates:halfCrate?{}:{[crate]:'1'},returnedBottles:{'A return bottle':String(returned)}}};
     const quote=reviewMixedRetailWholesaleCheckout(draft.lines.map(line=>({
       productId:line.productId,mode:line.confirmedPriceMode,quantity:line.quantity,
     })),[drink]);
     const submitted=prepareReviewedDepotSaleLines(draft.lines,quote);
     const out=previewMixedDepotSubmission(draft,submitted,{products:[drink],customers:[],swapRules:[],
       crateTypes:[{id:crate,name:'Fixture crate',is_legacy:false,pocket_count:20}]});
     const lines=out.lines;
     if (out.quotedTotalKobo!==String((wholesalePrice+500)*100)||lines[0].returnedBottles!==(partial ? 0 : 1)||lines[1].returnedBottles!==wholesaleBottles)
       throw Error('Mixed checkout returned unexpected physical allocations');
     const total = Number(out.quotedTotalKobo) / 100;
     const paid = total - (partialTender ? 500 : 0);
     const one = (req, saleLines, tender = paid) => pg.query(
       "select public.save_business_sale_v2($1,$2,$3,(now() at time zone 'Africa/Lagos')::date,$4,'cash',$5::jsonb,$6::jsonb,$7::jsonb) result",
       [depot,req,customer,tender,JSON.stringify(saleLines),
         JSON.stringify(out.returnedCrates),JSON.stringify(out.returnedBottles)]);
     const actor = async (who) => {
       await pg.exec('set role authenticated');
       await pg.query("select set_config('request.jwt.claim.sub',$1,false),set_config('depotflow.mixed_sale_rehearsal_depot',$2,false)",[who,depot]);
     };
     await actor(other);
     try {await one(req,lines);throw Error('Wrong owner passed');} catch(e){if(e.code!=='42501')throw e;}
     await actor(owner);
     if (requiredDeposit || staleStock || stalePrice) {
       const reason = requiredDeposit ? /requires an empties deposit/ :
         staleStock ? /Not enough stock for both lines/ : /price|pricing|details changed/i;
       for (let attempt = 0; attempt < 2; attempt++) {
         try { await one(req,lines); throw Error("Blocked fixture committed"); }
         catch(e) { if(e.code!=="22023"||!reason.test(e.message)) throw e; }
       }
       await pg.exec("reset role");
       const outcome = (await pg.query(`
         select (select total_bottles from public.stock where business_id=$1 and product_id=$2) stock,
           (select count(*)::int from public.sales where business_id=$1 and request_id=$3) sold,
           (select count(*)::int from public.stock_movements where business_id=$1 and product_id=$2 and quantity_change<0) moves,
           (select count(*)::int from public.bottle_obligations where business_id=$1 and customer_id=$4) owed
       `,[depot,product,req,customer])).rows[0];
       if(outcome.stock!==(staleStock ? 20 : 40)||outcome.sold!==0||outcome.moves!==0||outcome.owed!==0)
         throw Error(JSON.stringify(outcome));
       const scenario = requiredDeposit ? "Required deposit" : staleStock ? "Stale stock" : "Stale price";
       console.log(scenario + ": held twice with no sale, stock or customer obligation written.");
     } else {
     const saved=(await one(req,lines)).rows[0].result;
     const recovered=(await pg.query("select public.check_business_sale_request($1,$2,false) as result",[depot,req])).rows[0].result;
     const retry=(await one(req,lines)).rows[0].result;
     if(!saved.id||saved.id!==retry.id||recovered.status!=='saved'||recovered.saleId!==saved.id) throw Error(JSON.stringify({saved,recovered,retry}));
     try {await one(req,lines.slice().reverse());throw Error('Altered order reused request');} catch(e){if(e.code!=='22023')throw e;}
     if (partialTender) {
       try { await one(req,lines,total); throw Error("Changed tender reused a saved request"); }
       catch(e) { if(e.code!=="22023") throw e; }
     }
     await pg.exec('reset role');
     const savedMoney=(await pg.query(
       "select total_amount::int as total, paid_amount::int as paid from public.sales where id=$1",
       [saved.id])).rows[0];
     const moneyOwed=(await pg.query(
       "select amount::int as owing from public.money_owed where business_id=$1 and customer_id=$2",
       [depot,customer])).rows;
     if(savedMoney.total!==total||savedMoney.paid!==paid||
        (partialTender ? (moneyOwed.length!==1||moneyOwed[0].owing!==500) : moneyOwed.length!==0))
       throw Error(JSON.stringify({savedMoney,moneyOwed}));
     if(partialTender) console.log("Partial tender: one ₦500 customer balance after exact retry.");
     const stock=(await pg.query('select total_bottles from public.stock where business_id=$1 and product_id=$2',[depot,product])).rows[0].total_bottles;
     const effects=(await pg.query('select count(*)::int as n, sum(quantity_change)::int as bottles from public.stock_movements where sale_id=$1',[saved.id])).rows[0];
     const receipt=(await pg.query('select total_bottles,line_total::text from public.sale_items where sale_id=$1 order by total_bottles',[saved.id])).rows;
     if(stock!==40-soldBottles||effects.n!==2||effects.bottles!==-soldBottles||receipt.length!==2||receipt[0].total_bottles!==1||Number(receipt[0].line_total)!==500||receipt[1].total_bottles!==wholesaleBottles||Number(receipt[1].line_total)!==wholesalePrice) throw Error(JSON.stringify({stock,effects,receipt}));
     // Count effects across the whole isolated depot, not just the returned sale ID.
     // Otherwise an unexpected second sale or orphan stock move can hide from
     // receipt-scoped checks if it uses a different ID.
     const replayScope=(await pg.query(`
       select (select count(*)::int from public.sales where business_id=$1) sales,
              (select count(*)::int from public.sales where business_id=$1 and request_id=$2) request_sales,
              (select count(*)::int from public.stock_movements where business_id=$1 and product_id=$3 and quantity_change<0) debit_moves
     `,[depot,req,product])).rows[0];
     if(replayScope.sales!==1||replayScope.request_sales!==1||replayScope.debit_moves!==2)
       throw Error("Unexpected duplicate checkout effects: "+JSON.stringify(replayScope));
     const debt=(await pg.query('select quantity from public.bottle_obligations where business_id=$1 and customer_id=$2 and bottle_type=$3',[depot,customer,'A return bottle'])).rows;
     const emptyReturns=(await pg.query('select quantity from public.sale_empty_bottle_returns where sale_id=$1',[saved.id])).rows;
     const crateDebt=(await pg.query('select quantity from public.crate_obligations where business_id=$1 and customer_id=$2',[depot,customer])).rows;
     const lineReturns=(await pg.query('select total_bottles,bottles_returned,crates_returned from public.sale_items where sale_id=$1 order by total_bottles',[saved.id])).rows;
     if(debt.length!==(partial ? 1 : 0)||(partial && debt[0].quantity!==1)||emptyReturns[0]?.quantity!==returned||crateDebt.length!==0||
        lineReturns[0].bottles_returned!==(partial ? 0 : 1)||lineReturns[1].bottles_returned!==wholesaleBottles||lineReturns[1].crates_returned!==(halfCrate?0:1))
        throw Error(JSON.stringify({debt,emptyReturns,crateDebt,lineReturns}));
     console.log(partial ? 'Partial return: one owed bottle after immutable retry.' : 'Complete return: no bottles owed after immutable retry.');
     console.log('Authenticated SQL fixture: two receipt lines, one sale, two stock moves, exact read/identical retry, wrong owner and changed request denied.');
     }

   }
 }
} finally {await pg.close();}
