import { PHONE_ALERT_ENROLL, parseEnrollmentSubscription } from "@/domain/phone-alert-enrollment";
import { isUuid } from "@/domain/ids";
import { resolvePhoneEnrollment } from "@/lib/phone-alerts/enrollment-authority";

import { privateEnrollmentBody as privateBody, privateEnrollmentReply as reply } from "@/lib/phone-alerts/private-enrollment-http";

// A private Route Handler, not a Server Action: the latter traces incoming
// argument values in Next dev. Never return or log this credential body.
export async function POST(request:Request){
  if(new URL(request.url).pathname!==PHONE_ALERT_ENROLL)return reply(404);
  const depotId=request.headers.get("x-depotflow-depot");
  if(!depotId||!isUuid(depotId))return reply(404);
  const ready=await resolvePhoneEnrollment("change",depotId);
  if(!ready||ready.scope.state!=="off")return reply(404);
  let raw:unknown;
  try{raw=await privateBody(request);}catch{return reply(404);}
  const subscription=parseEnrollmentSubscription(raw);
  if(!subscription)return reply(404);
  try{
    const result=await ready.adapter.mutate({scope:ready.scope,deviceProof:ready.proof,subscription});
    return reply(result==="on"?204:409);
  }catch{return reply(409);}
}

// A dedicated method keeps off behind the same exact private ingress;
// the pilot never needs to allow general depot Home Server Action POSTs.
export async function DELETE(request:Request){
  const url=new URL(request.url);
  const length=request.headers.get("content-length");
  if(url.pathname!==PHONE_ALERT_ENROLL||url.search||request.headers.has("transfer-encoding")||
    (length!==null&&length!=="0"))return reply(404);
  const depotId=request.headers.get("x-depotflow-depot");
  if(!depotId||!isUuid(depotId))return reply(404);
  const ready=await resolvePhoneEnrollment("change",depotId);
  if(!ready)return reply(404);
  try{
    // Some adapters supply an empty stream for a bodyless DELETE. Do not
    // parse, log or accept a nonempty stream even when there is no length.
    const reader=request.body?.getReader();
    if(reader){
      let expired=false;
      const timer=setTimeout(()=>{expired=true;void reader.cancel().catch(()=>{});},1000);
      try{
        if(!(await reader.read()).done||expired){void reader.cancel().catch(()=>{});return reply(404);}
      }finally{clearTimeout(timer);reader.releaseLock();}
    }
    if(ready.scope.state==="off")return reply(204);
    const result=await ready.adapter.mutate({scope:ready.scope,deviceProof:ready.proof,subscription:null});
    return reply(result==="off"?204:409);
  }catch{return reply(409);}
}
