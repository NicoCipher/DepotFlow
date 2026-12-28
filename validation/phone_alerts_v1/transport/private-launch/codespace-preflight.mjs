// Normalize only metadata verified outside the staged process: repo/owner and
// Codespace status from GitHub; billing ceiling and included quota from account
// settings. A caller assertion or environment variable is never that proof.
import {privateAppOrigin} from "./private-app-origin.mjs";

const exactRepo="NicoCipher/DepotFlow";
const exactOwner="NicoCipher";
const maxAge=5*60_000;
const maxDuration=30*60_000;
const gitSha=/^[a-f0-9]{40}$/;

function observed(when,now){
  return Number.isSafeInteger(when)&&when<=now&&now-when<=maxAge;
}

export function privateSetupPreflight({
  pin, github, billing, runtime, phase, portsJson, now,
}={}) {
  if(!Number.isSafeInteger(now)||!pin||!github||!billing||!runtime||
     pin.kind!=="setup-only"||pin.repo!==exactRepo||pin.owner!==exactOwner||
     !gitSha.test(pin.sha??"")||runtime.repo!==pin.repo||runtime.sha!==pin.sha||
     !Number.isSafeInteger(pin.until)||now>=pin.until||pin.until-now>maxDuration||
     runtime.name!==pin.name||github.name!==pin.name||github.owner!==pin.owner||
     github.repo!==pin.repo||github.visibility!=="private"||github.cores!==2||
     !observed(github.checkedAt,now)||!observed(billing.checkedAt,now)||
     billing.owner!==pin.owner||billing.product!=="Codespaces"||
     billing.overageBlocked!==true||billing.paidBudgetCents!==0||
     !Number.isSafeInteger(billing.includedCoreMinutesRemaining)||
     billing.includedCoreMinutesRemaining<2*Math.ceil((pin.until-now)/60_000)||
     billing.includedStorageHeadroomConfirmed!==true||
     runtime.setupOnlyIsolated!==true||runtime.forwardingDomain!=="app.github.dev"||
     runtime.editorForwardingDisabled!==true||
     (phase==="running"?github.state!=="Available":phase!=="before"||github.state!=="Shutdown")) {
    return null;
  }
  try{
    const origin=privateAppOrigin(portsJson,pin.name,phase);
    return Object.freeze({origin,expiresAt:pin.until,sha:pin.sha});
  }catch{return null;}
}
