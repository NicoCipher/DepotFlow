import "server-only";
import type { EnrollmentSubscription } from "@/domain/phone-alert-enrollment";

export type PrivateEnrollmentScope={
  kind:"private-phone-preview-v1";
  ownerId:string;
  depotId:string;
  deviceId:string;
  origin:string;
  revision:number;
  expiresAt:number;
  applicationServerKey:string;
  state:"on"|"off";
};

export type PrivateBindingScope={
  origin:string; ownerId:string; depotId:string; pinRevision:number; expiresAt:number;
};

/**
 * An approved adapter must independently verify the exact non-production
 * deployment, Auth issuer/database and expiring operator pin. Resolve the
 * server-issued device proof for this signed owner; never trust a device ID
 * or deployment origin supplied by a browser. Mutate atomically checks the
 * verified membership, pin, device and current revision again; refuse
 * foreign bindings and reserve endpoints privately, without any send.
 */
export interface PrivateEnrollmentAdapter{
  resolveBinding(input:{ownerId:string;depotId:string}):Promise<PrivateBindingScope|null>;
  bindDevice(input:{scope:PrivateBindingScope;ticket:string;deviceProof:string}):Promise<boolean>;
  resolve(input:{ownerId:string;depotId?:string;deviceProof:string}):Promise<PrivateEnrollmentScope|null>;
  mutate(input:{scope:PrivateEnrollmentScope;deviceProof:string;subscription:EnrollmentSubscription|null}):Promise<"on"|"off"|"held">;
}

export function privatePhoneEnrollmentAdapter():PrivateEnrollmentAdapter|null{
  // No trusted deployment attester/private scoped store has been installed.
  // Deliberately no global enable env, request option or production fallback.
  return null;
}
