import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {assessEvidence} from "./review-crate-evidence.mjs";

const [e]=JSON.parse(fs.readFileSync(new URL("../docs/catalogue-evidence/opening-crate-variants.json",import.meta.url),"utf8")).records;
const cat=[{id:"exact",name:"Gulder",manufacturer:"NB"}];
const refs=[{id:"exact",packKind:"crate",pockets:12,crateCode:"nb-gulder",bottleGroup:"nb-gulder"}];
test("corroboration yields a review candidate, not operational approval",()=>{
  assert.equal(assessEvidence([e],cat,refs)[0].state,"candidate");
  assert.throws(()=>assessEvidence([{...e,reviewStatus:"approved"}],cat,refs),/Unsafe/);
  assert.throws(()=>assessEvidence([e,e],cat,refs),/Duplicate/);
});
test("ambiguous variant, crate identity, bottle group, pack size, and can substitution fail closed",()=>{
  assert.equal(assessEvidence([e],[...cat,...cat],refs)[0].state,"unmatched");
  for(const drift of [{crateCode:"nb12"},{bottleGroup:"nb-standard"},{pockets:20},{packKind:"carton_cans"},{officialVolumeMl:450}])
    assert.equal(assessEvidence([e],cat,[{...refs[0],...drift}])[0].state,"conflict");
});

test("stocked-variant evidence cannot masquerade as release-ready mappings", () => {
  const {records}=JSON.parse(fs.readFileSync(new URL("../docs/catalogue-evidence/stocked-bottle-crate-review.json",import.meta.url),"utf8"));
  assert.equal(records.length,16);
  assert.equal(new Set(records.map(r=>r.catalogueName)).size,16);
  assert.equal(records.filter(r=>r.state==="count_only").length,5);
  assert.equal(records.filter(r=>r.state==="unreleased_reference").length,11);
  for(const row of records) {
    assert.match(row.marketSource,/^https:\/\//);
    assert.ok(row.confirmedPockets>0 && row.marketBottleMl>0 && row.remainingCheck.trim());
    assert.equal(row.referenceCrate===null,row.state==="count_only");
    assert.equal(row.referenceBottleGroup===null,row.state==="count_only");
    assert.throws(()=>assessEvidence([row],[],[]),/Unsafe/);
  }
  const get=name=>records.find(r=>r.catalogueName===name);
  assert.equal(get("Star").referenceCrate,get("33").referenceCrate);
  assert.notEqual(get("Star").referenceBottleGroup,get("33").referenceBottleGroup);
  assert.notEqual(get("Gulder").referenceCrate,get("33").referenceCrate);
  assert.notEqual(get("Flying Fish").referenceBottleGroup,get("Trophy").referenceBottleGroup);
  assert.deepEqual(["Malta","Small Ice","Small Stout"].map(n=>get(n).confirmedPockets),[24,24,24]);
});
