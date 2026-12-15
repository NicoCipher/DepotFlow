import { randomBytes } from "node:crypto";
import { isUuid } from "@/domain/ids";
import { PHONE_ALERT_DEVICE } from "@/domain/phone-alert-enrollment";
import { resolvePrivateDeviceBinding } from "@/lib/phone-alerts/enrollment-authority";
import { privateEnrollmentBody, privateEnrollmentReply } from "@/lib/phone-alerts/private-enrollment-http";

export async function POST(request:Request){
  if(new URL(request.url).pathname!==PHONE_ALERT_DEVICE)return privateEnrollmentReply(404);
  const depotId=request.headers.get("x-depotflow-depot");
  if(!depotId||!isUuid(depotId))return privateEnrollmentReply(404);
  const ready=await resolvePrivateDeviceBinding(depotId);
  if(!ready)return privateEnrollmentReply(404);
  try{
    const body=await privateEnrollmentBody(request);
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==1||
      !("ticket" in body)||typeof body.ticket!=="string"||!(/^[A-Za-z0-9_-]{43}$/.test(body.ticket)))
      return privateEnrollmentReply(404);
    // Never use an incoming device identity. The existing independently
    // pinned UUID can receive only this freshly minted, short-lived proof.
    const deviceProof=randomBytes(32).toString("base64url");
    const binding=await ready.adapter.bindDevice({scope:ready.scope,ticket:body.ticket,deviceProof});
    const remaining=Math.floor((ready.scope.expiresAt-Date.now())/1000);
    if(!binding||remaining<1)return privateEnrollmentReply(404);
    return privateEnrollmentReply(204,{"Set-Cookie":
      `__Host-df-phone-device=${deviceProof}; Max-Age=${remaining}; Path=/; Secure; HttpOnly; SameSite=Strict`});
  }catch{return privateEnrollmentReply(404);}
}
