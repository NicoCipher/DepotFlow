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
