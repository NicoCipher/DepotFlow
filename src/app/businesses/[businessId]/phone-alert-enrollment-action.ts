"use server";

import { type EnrollmentResult } from "@/domain/phone-alert-enrollment";
import { isUuid } from "@/domain/ids";
import { resolvePhoneEnrollment } from "@/lib/phone-alerts/enrollment-authority";

export async function disablePhoneEnrollment(depotId:string):Promise<EnrollmentResult>{
  if(typeof depotId!=="string"||!isUuid(depotId))return {status:"held"};
  const ready=await resolvePhoneEnrollment("change",depotId);
  if(!ready)return {status:"held"};
  try{
    const result=await ready.adapter.mutate({scope:ready.scope,deviceProof:ready.proof,subscription:null});
    return result==="off"?{status:"off"}:{status:"held"};
  }catch{return {status:"held"};}
}
