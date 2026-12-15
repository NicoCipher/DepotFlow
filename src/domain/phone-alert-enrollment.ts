export const PHONE_ALERT_SCOPE="/_depotflow/phone-alerts/";
export const PHONE_ALERT_WORKER=PHONE_ALERT_SCOPE+"worker-v1.js";
export const PHONE_ALERT_ENROLL=PHONE_ALERT_SCOPE+"enrollment";
export const PHONE_ALERT_DEVICE="/_depotflow/phone-alerts/device";

export type EnrollmentSubscription={
  endpoint:string;
  p256dh:string;
  auth:string;
};
export type EnrollmentResult={status:"on"|"off"|"held"};

function record(value:unknown):Record<string,unknown>|null{
  return value!==null&&typeof value==="object"&&!Array.isArray(value)
    ? value as Record<string,unknown> : null;
}

export function parseEnrollmentSubscription(input:unknown):EnrollmentSubscription|null{
  const value=record(input), keys=record(value?.keys);
  // Bound the only provider target agreed in the isolated sender rehearsal.
  // Enrollment does not connect to this URL or accept a callback/origin.
  if(!value||!keys||Object.keys(value).some(key=>!["endpoint","keys","expirationTime"].includes(key))||
    Object.keys(keys).length!==2||
    typeof value.endpoint!=="string"||
    !/^https:\/\/fcm\.googleapis\.com\/fcm\/send\/[A-Za-z0-9_:-]{16,320}$/.test(value.endpoint)||
    (value.expirationTime!==null&&value.expirationTime!==undefined)||
    typeof keys.p256dh!=="string"||!/^B[A-Za-z0-9_-]{86}$/.test(keys.p256dh)||
    typeof keys.auth!=="string"||!/^[A-Za-z0-9_-]{22}$/.test(keys.auth))return null;
  return {endpoint:value.endpoint,p256dh:keys.p256dh,auth:keys.auth};
}
