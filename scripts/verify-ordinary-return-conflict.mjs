// Runs only inside the existing disposable PGlite release replay.
import fs from "node:fs";

function replaceOnce(source,anchor,replacement) {
  if(source.split(anchor).length!==2) throw Error("Return rehearsal fixture anchor changed");
  return source.replace(anchor,()=>replacement);
}
function beforeOnce(source,marker) {
  const parts=source.split(marker);
  if(parts.length!==2) throw Error("Return rehearsal fixture boundary changed");
  return parts[0];
}
function rollbackTail(source,replacement) {
  if(!/\nrollback;\s*$/.test(source)) throw Error("Return rehearsal rollback boundary changed");
  return source.replace(/\nrollback;\s*$/,()=>replacement);
}
function rewrite(source,pairs) {
  for(const [anchor,replacement] of pairs) source=replaceOnce(source,anchor,replacement);
  return source;
}

export async function verifyOrdinaryReturnConflict(db,go,protection) {
await go("docs/release-evidence/candidate-customer-return-v2.sql");
// The existing agreement replay installed the reserved-unit calculation.
// Apply only the two reviewed protection hooks now that V2 is present.
const guard=protection.split("\ndo $protect$");
if(guard.length!==2 || !/\nrollback;\s*$/.test(guard[1])) throw Error("Review protection hooks before replay");
await db.exec("begin;\ndo $protect$"+rollbackTail(guard[1],"\ncommit;"));
const where="where n.nspname='private' and p.proname in ('record_customer_empty_intake','record_customer_return_v2_with_crate','record_customer_empty_intake_by_agreement')";
const inspect=async()=> (await db.query("select p.proname, md5(pg_get_functiondef(p.oid)) as hash,proacl::text as acl,prosecdef from pg_proc p join pg_namespace n on n.oid=p.pronamespace "+where+" order by p.proname")).rows;
// The later reviewed brewery-purchase candidate rewrites these two exact
// intake anchors; replay just its intake portion in this disposable database.
const staged=(await db.query("select pg_get_functiondef('private.record_customer_empty_intake(uuid,uuid,uuid,date,jsonb,jsonb,jsonb,jsonb)'::regprocedure) as def")).rows[0].def;
const brewery=fs.readFileSync("docs/release-evidence/candidate-brewery-returns-purchases.sql","utf8");
let intake=staged;
const intakeSplices=[...brewery.matchAll(/intake:=pg_temp.return_pool_replace\(intake,\s*\$a\$([\s\S]*?)\$a\$,\s*\$b\$([\s\S]*?)\$b\$\);/g)];
if(intakeSplices.length!==2) throw Error("Review brewery intake anchors before replay");
for(const match of intakeSplices) intake=replaceOnce(intake,match[1],match[2]);
await db.exec(intake);
const old=await inspect();
console.log("STAGED ORIGINAL",old);
for (const [name,hash] of Object.entries({record_customer_empty_intake:'031ae84ac6686fe892a9e6d7fef94bbf',record_customer_empty_intake_by_agreement:'ad79e9426739b9750e60c74b08d3d2d0',record_customer_return_v2_with_crate:'8ecb8734189b8a3daae426b1a89606f3'})) {
 if(old.find(x=>x.proname===name)?.hash!==hash) throw Error("Staged differs from installed "+name);
}
await go("docs/release-evidence/candidate-ordinary-return-conflict-fix.sql");
console.log("STAGED UPGRADED",await inspect());
// Test exact deployed post-brewery behavior, not the pre-brewery fixture.
// Only the known stale conflicts change; real physical stock is now posted once.
const ordinary=rewrite(fs.readFileSync("supabase/tests/business-browser/verify_customer_empty_intake.sql","utf8"),[
 ["exception when serialization_failure then null; end;","exception when sqlstate 'PT409' then null; end;"],
 ["receipt ->>'stockPosted' is distinct from 'false'","receipt ->>'stockPosted' is distinct from 'true'"],
 ["or\n     exists(select from private.customer_empty_intake_bottle_context)","or\n     (select coalesce(sum(quantity),0) from private.brewery_surplus_empty_stock where business_id='aac00000-0000-4000-8000-000000000011')<>2 or\n     exists(select from private.customer_empty_intake_bottle_context)"]
]);
await db.exec(ordinary);
console.log("PASS upgraded ordinary receipt, stale conflict, no duplicate physical stock");
const agreement=rewrite(beforeOnce(fs.readFileSync("supabase/tests/business-browser/verify_owner_agreed_empty_settlement.sql","utf8"), "-- Synthetically seed one sale"),[
 ["exception when serialization_failure then null; end;","exception when sqlstate 'PT409' then null; end;"],
 ["saved ->>'stockPosted' is distinct from 'false'","saved ->>'stockPosted' is distinct from 'true'"],
 ["or\n     exists(select from private.customer_agreed_empty_settlement_context)","or\n     (select coalesce(sum(quantity),0) from private.brewery_surplus_empty_stock where business_id='aac00000-0000-4000-8000-000000000011')<>69 or\n     exists(select from private.customer_agreed_empty_settlement_context)"]
])+"\nrollback;";
await db.exec(agreement);
console.log("PASS upgraded agreed return, stale balance, no duplicate stock");
const v2setup=beforeOnce(fs.readFileSync("supabase/tests/business-browser/verify_customer_empty_intake.sql","utf8"),"set local role authenticated;");
await db.exec(v2setup+`
alter table public.crate_obligations disable trigger legacy_scope_business_write;
insert into public.crate_obligations(customer_id,business_id,crate_type_id,crate_type,quantity)
values ('aac00000-0000-4000-8000-000000000021','aac00000-0000-4000-8000-000000000011','aac00000-0000-4000-8000-000000000031','Synthetic IB',3);
alter table public.crate_obligations enable trigger legacy_scope_business_write;
insert into private.customer_return_v2_gate values ('aac00000-0000-4000-8000-000000000011',true);
set local role authenticated;
do $v2$
declare
 d constant uuid:='aac00000-0000-4000-8000-000000000011';
 c constant uuid:='aac00000-0000-4000-8000-000000000021';
 req constant uuid:='aac00000-0000-4000-8000-000000000051';
 newer constant uuid:='aac00000-0000-4000-8000-000000000052';
 crate constant uuid:='aac00000-0000-4000-8000-000000000031';
 dt constant date:=(now() at time zone 'Africa/Lagos')::date;
 bare jsonb:=jsonb_build_array(jsonb_build_object('crateId',crate,'quantity',1));
 credit jsonb:=jsonb_build_object('crateId',crate,'expectedOwed',3,'quantity',1);
 saved jsonb;
begin
 perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000002',true);
 begin
  perform public.record_customer_return_v2(d,c,req,dt,'[]',bare,'[]','[]',credit);
  raise exception 'Foreign owner wrote return';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','aac00000-0000-4000-8000-000000000001',true);
 begin
  perform public.record_customer_return_v2(d,c,req,dt,'[]',bare,'[]','[]',jsonb_set(credit,'{expectedOwed}','4'));
  raise exception 'Stale crate debt accepted';
 exception when sqlstate 'PT409' then null; end;
 saved:=public.record_customer_return_v2(d,c,req,dt,'[]',bare,'[]','[]',credit);
 if saved->>'crateRemaining' is distinct from '2' or saved->>'crateCredit' is distinct from '1' or saved->>'stockPostingVersion' is distinct from '2' then
  raise exception 'Wrong crate return receipt';
 end if;
 if public.record_customer_return_v2(d,c,req,dt,'[]',bare,'[]','[]',credit) is distinct from saved then
   raise exception 'Exact crate retry differs';end if;
 begin
  perform public.record_customer_return_v2(d,c,newer,dt,'[]',bare,'[]','[]',credit);
  raise exception 'Stale crate again accepted';
 exception when sqlstate 'PT409' then null; end;
end $v2$;
reset role;
do $ledger$
begin
 if (select quantity from public.crate_obligations where customer_id='aac00000-0000-4000-8000-000000000021') is distinct from 2
 or (select quantity from public.empty_crate_stock where crate_type_id='aac00000-0000-4000-8000-000000000031') is distinct from 1
 or (select count(*) from private.customer_empty_intake_receipts where business_id='aac00000-0000-4000-8000-000000000011')<>1
 or exists(select from private.customer_return_v2_stock_context) or exists(select from private.customer_return_v2_crate_context)
 then raise exception 'Crate debt or physical stock posted more than once'; end if;
end $ledger$;
rollback;`);
console.log("PASS upgraded V2 crate intake, stale conflict, same receipt and single stock/debt movement");


const depositFixture=replaceOnce(rollbackTail(fs.readFileSync("supabase/tests/business-browser/verify_sale_deposit_liability.sql","utf8"),""),"update private.business_sales_gate set enabled=true where singleton;","update private.full_checkout_pilot set enabled=true,business_id='a7300000-0000-4000-9000-000000000001' where singleton;");
await db.exec(depositFixture+`
insert into private.customer_return_v2_gate values ('a7300000-0000-4000-9000-000000000001',true);
do $protected$
begin
 if private.deposit_reserved_empty_units('a7300000-0000-4000-9000-000000000001','a7300000-0000-4000-9000-000000000051','bottle','A return bottle')<>20
 or private.deposit_reserved_empty_units('a7300000-0000-4000-9000-000000000001','a7300000-0000-4000-9000-000000000051','crate','a7300000-0000-4000-9000-000000000031')<>1
 then raise exception 'Fixture must reserve real deposit pieces'; end if;
end $protected$;
create temp view protected_stock_snapshot as
select
 (select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) from public.empty_crate_stock t where business_id='a7300000-0000-4000-9000-000000000001') as crates,
 (select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) from public.empty_bottle_stock t where business_id='a7300000-0000-4000-9000-000000000001') as bottles,
 (select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) from private.brewery_surplus_empty_stock t where business_id='a7300000-0000-4000-9000-000000000001') as surplus;
create temp table protected_stock_before as select * from protected_stock_snapshot;
set local role authenticated;
do $credits$
declare
 d constant uuid:='a7300000-0000-4000-9000-000000000001';
 c constant uuid:='a7300000-0000-4000-9000-000000000051';
 r constant uuid:='a7300000-0000-4000-9000-000000000071';
 crate constant uuid:='a7300000-0000-4000-9000-000000000031';
 dt constant date:=(now() at time zone 'Africa/Lagos')::date;
begin
 perform set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
 begin
  perform public.record_customer_empty_intake(d,c,r,dt,'[]','[]','[{"bottleType":"A return bottle","quantity":1}]','[{"bottleType":"A return bottle","quantity":1,"expectedOwed":20,"fromFullSets":0}]');
  raise exception 'Reserved bottle accepted';
 exception when sqlstate 'PT409' then
  if sqlerrm<>'Check the original deposit receipt for these bottles' then raise;end if;
 end;
 begin
  perform public.record_customer_return_v2(d,c,r,dt,'[]',jsonb_build_array(jsonb_build_object('crateId',crate,'quantity',1)),'[]','[]',jsonb_build_object('crateId',crate,'expectedOwed',1,'quantity',1));
  raise exception 'Reserved crate accepted';
 exception when sqlstate 'PT409' then
  if sqlerrm<>'Check the original deposit receipt for these crates' then raise;end if;
 end;
end $credits$;
reset role;
do $protected_ledger$
begin
 if (select quantity from public.bottle_obligations where customer_id='a7300000-0000-4000-9000-000000000051') is distinct from 20
 or (select quantity from public.crate_obligations where customer_id='a7300000-0000-4000-9000-000000000051') is distinct from 1
 or exists(select from private.customer_empty_intake_receipts where business_id='a7300000-0000-4000-9000-000000000001')
 or exists(select from private.deposit_return_intakes where business_id='a7300000-0000-4000-9000-000000000001')
 or (select to_jsonb(x) from protected_stock_before x) is distinct from (select to_jsonb(x) from protected_stock_snapshot x)
 or (select count(*) from private.sale_deposit_liabilities where business_id='a7300000-0000-4000-9000-000000000001' and amount=3000)<>1
 then raise exception 'Reserved return changed debt or receipt'; end if;
end $protected_ledger$;
rollback;`);
console.log("PASS protected bottle and crate remain attached to original deposit receipt");

}
