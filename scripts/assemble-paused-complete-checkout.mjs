// Offline release-candidate assembly. It never opens a DB connection.
import {readFileSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";

const [pinFile,out,...extra]=process.argv.slice(2);
assert.ok(pinFile && out && !extra.length,"Usage: node assemble-paused-complete-checkout.mjs <reviewed-pins.json> <candidate.sql>");
const pins=JSON.parse(readFileSync(pinFile,"utf8"));
const evidence="docs/release-evidence/";
const read=(name)=>readFileSync(evidence+name,"utf8");
const sha256=s=>createHash("sha256").update(s).digest("hex");
const old=read("paused-full-checkout-release.sql");
assert.equal(sha256(old),"44b4843f41396470016a1b6cec6c0b6f7170401f31672f1fd1dcff952e061e08",
  "The previously reviewed paused bundle changed; do not assemble");
assert.match(old,/\ncommit;\s*$/i);
for(const name of ["writer","guard","recovery"]){
 assert.match(pins[name]??"",/^[a-f0-9]{32}$/,"Missing exact reviewed database function fingerprint: "+name);
}
const edits={writer:[],guard:[],recovery:[]};
const swap=(anchor,replacement)=>edits.writer.push([anchor,replacement]);
  swap('  v_has_shortage boolean := false;', '  v_has_shortage boolean := false;\n  v_complete jsonb;\n  v_complete_line jsonb;\n  v_complete_index integer;');
  swap('  select * into v_sale from public.sales where business_id=p_business_id and request_id=p_request_id;', `  select value->'completeReturnSet',value,ord::integer-1 into v_complete,v_complete_line,v_complete_index
    from jsonb_array_elements(p_lines) with ordinality x(value,ord) where value ? 'completeReturnSet' limit 1;
  if v_complete is not null then
    if jsonb_typeof(v_complete) is distinct from 'object'
       or (select count(*) from jsonb_array_elements(p_lines) x where x ? 'completeReturnSet')<>1
       or coalesce(v_complete_line->'emptyDecisions','[]'::jsonb)<>'[]'::jsonb
       or (v_complete_line->'quantity'->>'crates') is distinct from '1'
       or (v_complete_line->'quantity'->>'fraction') is distinct from '0'
       or (v_complete_line->'quantity'->>'bottles') is distinct from '0'
       or coalesce(v_complete_line->'quantity'->>'eighths','0')<>'0'
       or v_complete_line->>'productId' is distinct from v_complete->>'owedProductId' then
      raise exception 'Use one verified complete return on one full-crate line in this checkout.' using errcode='22023';
    end if;
    v_payload:=v_payload||jsonb_build_object('completeReturnSet',v_complete);
  end if;
  select * into v_sale from public.sales where business_id=p_business_id and request_id=p_request_id;`);
  swap('  if v_actual_crates_total<v_settled_crates_total\n    or v_actual_bottles_total<v_settled_bottles_total then',
    `  if v_actual_crates_total < v_settled_crates_total - coalesce((v_complete_line->>'returnedCrates')::int,0)
    or v_actual_bottles_total < v_settled_bottles_total - coalesce((v_complete_line->>'returnedBottles')::int,0) then`);
  swap('  perform private.check_business_sale_empty_choices(p_business_id,p_lines,p_returned_crates,p_returned_bottles);', `  if v_complete is null then
    perform private.check_business_sale_empty_choices(p_business_id,p_lines,p_returned_crates,p_returned_bottles);
  elsif jsonb_array_length(p_lines)>1 then
    perform private.check_business_sale_empty_choices(p_business_id,p_lines-v_complete_index,p_returned_crates,p_returned_bottles);
  elsif jsonb_array_length(p_returned_crates)<>0 or jsonb_array_length(p_returned_bottles)<>0 then
    raise exception 'Ordinary returns need their own sale lines.' using errcode='22023';
  end if;`);
  swap('  if v_total>p_paid then', `  if v_complete is not null then
    perform private.post_single_complete_checkout_return(p_business_id,v_id,p_request_id);
  end if;
  if v_total>p_paid then`);

for(const [table,kind,field] of [["sale_empty_crate_returns","crate","crate_type_id"],["sale_empty_bottle_returns","bottle","bottle_type"]]){
 const anchor="elsif tg_table_name='"+table+"' and tg_op='INSERT' then";
 edits.guard.push([anchor,anchor+"\n      if private.complete_checkout_return_proves(new.business_id,new.sale_id,'"+kind+"',new."+field+"::text,new.quantity) then return new; end if;"]);
}
const tail="'owing',sale.total_amount-sale.paid_amount,'deposit',deposit,'account',sale.account_receipt);";
edits.recovery.push([tail,tail.slice(0,-1)+` || coalesce((
  select jsonb_build_object('completeReturn',jsonb_build_object(
    'version',p.proof->'version','receivedCrate',(p.proof->'receivedCrate')-'id',
    'receivedBottles',(select jsonb_agg(jsonb_build_object(
      'name',x.value->'name','quantity',x.value->'quantity','stockKey',x.ordinality::text) order by x.ordinality)
      from jsonb_array_elements(p.proof->'receivedBottles') with ordinality x),
    'settled',(p.proof->'settled')-'sealedLine'))
  from private.checkout_complete_return_proofs p
  where (p.business_id,p.sale_id,p.request_id)=(sale.business_id,sale.id,p_request_id)
  ),'{}'::jsonb);`]);

const sigs={
 writer:"private.save_business_sale_v2(uuid,uuid,uuid,date,numeric,text,jsonb,jsonb,jsonb)",
 guard:"private.scope_legacy_operational_write()",
 recovery:"public.check_business_deposit_sale_request(uuid,uuid,boolean)",
};
const definitions=Object.keys(sigs).map(name=>`  ${name}_text text:=pg_get_functiondef('${sigs[name]}'::regprocedure);`).join("\n");
const checks=Object.keys(sigs).map(name=>`
  if md5(${name}_text) is distinct from '${pins[name]}'
  then raise exception 'The reviewed ${name} definition changed. Stop the checkout install.'; end if;`).join("\n");
const blocks=Object.entries(edits).flatMap(([name,items])=>items.map(([anchor,replacement],index)=>{
  assert.ok(!anchor.includes("$anchor$")&&!replacement.includes("$replacement$"));
  return `
  a:=$anchor$${anchor}$anchor$;
  if (length(${name}_text)-length(replace(${name}_text,a,'')))/length(a)<>1
  then raise exception 'Missing or ambiguous reviewed ${name} anchor ${index+1}.'; end if;
  ${name}_text:=replace(${name}_text,a,$replacement$${replacement}$replacement$);`;
})).join("\n");
const install=`
do $install_complete_checkout$
declare
${definitions}
  a text;
begin
  if not exists(select 1 from private.full_checkout_pilot where singleton and not enabled and business_id is null for share)
  then raise exception 'Complete checkout may only install with no pilot selected.'; end if;
  ${checks}
  ${blocks}
  execute writer_text;
  execute guard_text;
  execute recovery_text;
end;
$install_complete_checkout$;
`;
const extraSql=["shared-return-bottle-identity.sql","complete-return-atomic-candidate.sql",
 "candidate-owner-checkout-complete-return-options.sql"].map(name=>read(name)).join("\n");
const probe=read("verify-paused-complete-checkout-install.sql").replace(/^begin isolation level repeatable read read only;$/m,"")
 .replace(/\nrollback;\s*$/,"");
const output=old.replace(/\ncommit;\s*$/i,"\n")+extraSql+"\n"+install+"\n"+probe+"\ncommit;\n";
writeFileSync(out,output,{flag:"wx"});
console.log("Candidate SHA-256: "+sha256(output));
