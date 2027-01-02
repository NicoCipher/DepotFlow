import {isUuid} from "./ids.ts";
import type {ActualReturn,CrateReturnCredit} from "./customer-return-intake.ts";

export type HeldV2Return = {requestId:string;date:string;plan:ActualReturn;version:2;agreement?:never;crateCredit?:CrateReturnCredit};
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==="object"&&!Array.isArray(value);
const quantity=(value:unknown,max=9999):value is number=>typeof value==="number"&&Number.isSafeInteger(value)&&value>0&&value<=max;
const text=(v:unknown):v is string=>typeof v==="string"&&v.trim().length>0;
const uuid=(v:unknown):v is string=>typeof v==="string"&&isUuid(v);
const family=(v:unknown)=>v==="NB"||v==="IB"||v==="GN";
/** Reject malformed or oversized persisted bodies without rewriting them. */
export function isHeldV2Return(value:unknown):value is HeldV2Return {
  if(!object(value)||value.version!==2||value.agreement!==undefined||!uuid(value.requestId)||
    typeof value.date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value.date)||!object(value.plan))return false;
  const p=value.plan;
  try{
    if(new TextEncoder().encode(JSON.stringify(p)).length>32768)return false;
  }catch{return false;}
  if(!Array.isArray(p.complete)||!Array.isArray(p.bare)||!Array.isArray(p.loose)||!Array.isArray(p.credits)||
    !p.complete.every(x=>object(x)&&family(x.brewery)&&quantity(x.quantity))||
    !p.bare.every(x=>object(x)&&uuid(x.crateId)&&quantity(x.quantity))||
    !p.loose.every(x=>object(x)&&text(x.bottleType)&&quantity(x.quantity))||
    !p.credits.every(x=>object(x)&&text(x.bottleType)&&quantity(x.quantity)&&quantity(x.expectedOwed,999999999)&&x.quantity<=x.expectedOwed&&
      typeof x.fromFullSets==="number"&&Number.isSafeInteger(x.fromFullSets)&&x.fromFullSets>=0&&x.fromFullSets<=9999&&(x.brewery===null||x.brewery===undefined||family(x.brewery)))||
    !p.complete.length&&!p.bare.length&&!p.loose.length)return false;
  if(value.crateCredit!==undefined){
    const credit=value.crateCredit;
    if(!object(credit)||!uuid(credit.crateId)||!quantity(credit.quantity)||!quantity(credit.expectedOwed,999999999)||credit.quantity>credit.expectedOwed||
      Object.keys(credit).length!==3)return false;
  }
  return true;
}

export function matchesHeldV2Receipt(value:unknown,held:HeldV2Return):boolean {
  if(!object(value)||value.requestId!==held.requestId||value.stockPostingVersion!==2)return false;
  const credit=held.crateCredit;
  return credit
    ?value.crateCredit===credit.quantity&&value.crateRemaining===credit.expectedOwed-credit.quantity
    :value.crateCredit===undefined&&value.crateRemaining===undefined;
}

/** Exact bytes and the original claim epoch must still be present in the
 * same browser key under the same lock before clearing a recovered return. */
export function isReturnClaimEpoch(value:unknown):value is string {
  return typeof value==="string"&&/^[a-f0-9]{32}$/.test(value);
}
export function heldReturnClaimStillMatches(raw:string|null,epoch:string|null,expectedRaw:string,expectedEpoch:string|null):boolean {
  return isReturnClaimEpoch(expectedEpoch)&&raw===expectedRaw&&epoch===expectedEpoch;
}
