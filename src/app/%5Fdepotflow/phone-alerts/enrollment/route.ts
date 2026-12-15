import { PHONE_ALERT_ENROLL, parseEnrollmentSubscription } from "@/domain/phone-alert-enrollment";
import { isUuid } from "@/domain/ids";
import { resolvePhoneEnrollment } from "@/lib/phone-alerts/enrollment-authority";

const MAX_BYTES=1024;
const reply=(status:number)=>new Response(null,{status,headers:{"Cache-Control":"private, no-store"}});

async function privateBody(request:Request):Promise<unknown>{
  const length=request.headers.get("content-length");
  if(request.headers.get("content-type")!=="application/json"||
    (length!==null&&(!/^\d{1,4}$/.test(length)||Number(length)>MAX_BYTES)))return null;
  const reader=request.body?.getReader();
  if(!reader)return null;
  const body=new Uint8Array(MAX_BYTES);
  let size=0;
  let timedOut=false;
  const deadline=setTimeout(()=>{timedOut=true;void reader.cancel().catch(()=>{});},2500);
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      if(size+value.byteLength>MAX_BYTES){await reader.cancel();return null;}
      body.set(value,size);
      size+=value.byteLength;
    }
    if(timedOut)return null;
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(body.subarray(0,size)));
  }catch{return null;}
  finally{clearTimeout(deadline);reader.releaseLock();}
}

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
