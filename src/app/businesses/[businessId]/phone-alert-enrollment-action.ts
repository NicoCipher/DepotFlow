"use server";

import { parseEnrollmentSubscription, type EnrollmentResult } from "@/domain/phone-alert-enrollment";
import { isUuid } from "@/domain/ids";
import { resolvePhoneEnrollment } from "@/lib/phone-alerts/enrollment-authority";

export async function changePhoneEnrollment(depotId:string,input:unknown):Promise<EnrollmentResult>{
  if(typeof depotId!=="string"||!isUuid(depotId))return {status:"held"};
  const ready=await resolvePhoneEnrollment("change",depotId);
  if(!ready)return {status:"held"};
  const subscription=input===null?null:parseEnrollmentSubscription(input);
  if(input!==null&&!subscription)return {status:"held"};
  if(subscription&&ready.scope.state!=="off")return {status:"held"};
  try{
    const result=await ready.adapter.mutate({scope:ready.scope,deviceProof:ready.proof,subscription});
    return result===(subscription?"on":"off")?{status:result}:{status:"held"};
  }catch{return {status:"held"};}
}
