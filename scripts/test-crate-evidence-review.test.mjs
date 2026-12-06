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
