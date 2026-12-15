import "server-only";

const MAX_BYTES=1024;
export const privateEnrollmentReply=(status:number,headers?:HeadersInit)=>{
  const safeHeaders=new Headers(headers);
  safeHeaders.set("Cache-Control","private, no-store");
  return new Response(null,{status,headers:safeHeaders});
};

export async function privateEnrollmentBody(request:Request):Promise<unknown>{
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

