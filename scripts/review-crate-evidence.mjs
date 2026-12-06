// Offline reviewer. It never emits a migration or changes stock or setup_ready.
import fs from "node:fs";
import { pathToFileURL } from "node:url";

export function assessEvidence(records, catalog, currentReferences) {
  if (!Array.isArray(records) || !Array.isArray(catalog) || !Array.isArray(currentReferences))
    throw new Error("Invalid evidence input");
  const seen=new Set();
  return records.map(e => {
    if (!e || typeof e.catalogueName!=="string" || !e.catalogueName ||
        !["NB","IB","GN"].includes(e.manufacturer) || e.reviewStatus!=="candidate" ||
        e.packKind!=="crate" || !Number.isSafeInteger(e.pockets) || e.pockets<1 || e.pockets>120 ||
        !Number.isSafeInteger(e.volumeMl) || e.volumeMl<1 ||
        typeof e.crateCode!=="string" || !e.crateCode ||
        typeof e.bottleGroup!=="string" || !e.bottleGroup ||
        typeof e.fieldEvidence!=="string" || !e.fieldEvidence.trim() ||
        typeof e.remainingCheck!=="string" || !e.remainingCheck.trim() ||
        typeof e.volumeEvidence!=="string" || !e.volumeEvidence.startsWith("https://")) throw new Error("Unsafe evidence record");
    const key=JSON.stringify([e.catalogueName,e.manufacturer]);
    if (seen.has(key)) throw new Error("Duplicate exact evidence");
    seen.add(key);
    const matches=catalog.filter(c=>c.name===e.catalogueName && c.manufacturer===e.manufacturer);
    if (matches.length!==1 || !matches[0].id)
      return {name:e.catalogueName, state:"unmatched", reason:"No unique exact catalogue variant"};
    const id=matches[0].id, match=currentReferences.filter(r=>r.id===id);
    if (match.length!==1) return {name:e.catalogueName,state:"unmatched",reason:"No unique current count and reference row"};
    const r=match[0];
    if (r.packKind!==e.packKind || r.pockets!==e.pockets || r.crateCode!==e.crateCode || r.bottleGroup!==e.bottleGroup ||
        (r.officialVolumeMl!=null && r.officialVolumeMl!==e.volumeMl))
      return {name:e.catalogueName,state:"conflict",reason:"Count basis or reference evidence disagrees; reconcile without changing saved figures"};
    return {name:e.catalogueName,state:"candidate",reason:e.remainingCheck};
  });
}

if(import.meta.url===pathToFileURL(process.argv[1]??"").href) {
  const path=process.argv[2];
  if(!path)throw new Error("Provide a local read-only catalogue/reference JSON snapshot");
  const evidence=JSON.parse(fs.readFileSync(new URL("../docs/catalogue-evidence/opening-crate-variants.json",import.meta.url),"utf8"));
  const input=JSON.parse(fs.readFileSync(path,"utf8"));
  console.log(JSON.stringify(assessEvidence(evidence.records,input.catalog,input.references),null,2));
}
