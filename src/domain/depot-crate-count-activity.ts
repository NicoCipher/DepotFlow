import { isUuid } from "./ids.ts";
import { recordDate } from "./records.ts";

type Cursor = { businessDate:string; recordedAt:string; requestId:string };
export type CountActivityItem = Cursor & {
  kind:"ordinary_crate_count"; crateTypeId:string; previous:number; quantity:number; difference:number;
};

function record(value:unknown):Record<string,unknown>|null {
  return value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null;
}

export function parseCountActivityCursor(value:unknown):Cursor|null {
  const x=record(value);
  const businessDate=recordDate(x?.businessDate);
  if (!businessDate||typeof x?.recordedAt!=="string"||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(x.recordedAt)||
      !recordDate(x.recordedAt.slice(0,10))||!Number.isFinite(Date.parse(x.recordedAt))||
      typeof x.requestId!=="string"||!isUuid(x.requestId)) return null;
  return {businessDate,recordedAt:x.recordedAt,requestId:x.requestId};
}

function count(value:unknown):value is number {
  return typeof value==="number"&&Number.isSafeInteger(value)&&value>=0&&value<=2147483647;
}

export function parseCountActivity(value:unknown):{events:CountActivityItem[];next:Cursor|null}|null {
  const root=record(value);
  if (!root||!Array.isArray(root.events)||root.events.length>20) return null;
  const events:CountActivityItem[]=[], seen=new Set<string>();
  for(const entry of root.events){
    const x=record(entry),key=parseCountActivityCursor(entry);
    if (!x||!key||seen.has(key.requestId.toLowerCase())||x.kind!=="ordinary_crate_count"||
        "totalPhysical" in x||"reservedPacking" in x||
        typeof x.crateTypeId!=="string"||!isUuid(x.crateTypeId)||!count(x.previous)||!count(x.quantity)||
        x.difference!==x.quantity-x.previous) return null;
    seen.add(key.requestId.toLowerCase());
    events.push({...key,kind:x.kind,crateTypeId:x.crateTypeId,previous:x.previous,quantity:x.quantity,difference:x.difference});
  }
  if(root.next===null)return {events,next:null};
  const next=parseCountActivityCursor(root.next),last=events.at(-1);
  if(!next||events.length!==20||!last||next.requestId!==last.requestId||
    next.businessDate!==last.businessDate||next.recordedAt!==last.recordedAt)return null;
  return {events,next};
}
