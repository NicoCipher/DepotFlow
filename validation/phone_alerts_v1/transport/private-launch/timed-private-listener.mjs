// Same setup-only response contract as hosted browser rehearsal; no provisioning,
// app routes or provider transport. Only the private launcher can supply proof.
import {createServer} from "node:http";
import {once} from "node:events";
import {setupResponse} from "./rehearsal-http.mjs";

const MAX_BODY=2048;
const APP_PORT=3167;

export async function boundedLoginBody(request) {
  if (request.method !== "POST") return undefined;
  const declared=request.headers["content-length"];
  if (declared!==undefined && (!/^\d{1,4}$/.test(declared)||Number(declared)>MAX_BODY)) {
    throw new Error("Oversized setup form");
  }
  const chunks=[];
  let bytes=0;
  for await (const chunk of request) {
    bytes+=chunk.length;
    if(bytes>MAX_BODY)throw new Error("Oversized setup form");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function privateLeaseValid({
  now=Date.now(), expiresAt, observedAt, expectedOrigin, verifiedPrivateOrigin,
}={}) {
  return Number.isSafeInteger(now)&&Number.isSafeInteger(expiresAt)&&Number.isSafeInteger(observedAt)&&
    observedAt<=now&&now-observedAt<=8_000&&
    now<expiresAt&&expiresAt-now<=30*60_000&&
    /^https:\/\/[a-z0-9-]+-3167[.]app[.]github[.]dev$/.test(expectedOrigin??"")&&
    expectedOrigin===verifiedPrivateOrigin;
}

export async function startTimedPrivateListener({runtime,loadPin,createSession,testEmail,readVerifiedLease,expiresAt}) {
  const expectedOrigin=runtime?.origin;
  const expectedHost=new URL(expectedOrigin).host;
  const verifyLease=async()=>privateLeaseValid({
    ...await readVerifiedLease(),now:Date.now(),expectedOrigin,expiresAt,
  });
  if(!await verifyLease())throw new Error("Private preview port is not verified");
  const server=createServer({maxHeaderSize:24_576,requestTimeout:5_000,headersTimeout:5_000},async(req,res)=>{
    try {
      if(req.headers.host!==expectedHost ||
         !["GET","HEAD","POST"].includes(req.method) ||
         (req.method==="POST"&&(req.url!=="/sign-in"||req.headers.origin!==expectedOrigin||
            req.headers["content-type"]!=="application/x-www-form-urlencoded"))) {
        res.writeHead(404,{"Cache-Control":"private, no-store"}).end();return;
      }
      const body=await boundedLoginBody(req);
      const result=await setupResponse({
        req:{requestTarget:req.url,host:req.headers.host,method:req.method,
          origin:req.headers.origin,contentType:req.headers["content-type"],body,cookie:req.headers.cookie},
        runtime,createSession,testEmail,loadPin,verifyLease,
      });
      res.writeHead(result.status,result.headers).end(result.body);
    }catch{
      if(!res.headersSent)res.writeHead(404,{"Cache-Control":"private, no-store"});
      res.end();
    }
  });
  server.listen(APP_PORT,"127.0.0.1");
  await once(server,"listening");
  const address=server.address();
  if(typeof address!=="object"||address?.address!=="127.0.0.1"||address.port!==APP_PORT){
    server.closeAllConnections();server.close();throw new Error("Unexpected preview listener");
  }
  let stopping=false;
  const stop=()=>{
    if(stopping)return;
    stopping=true;
    clearInterval(watch);
    server.close();server.closeAllConnections();
  };
  // Do not eagerly reuse an old proof when the supervision process fails.
  const watch=setInterval(async()=>{try{if(!await verifyLease())stop();}catch{stop();}},2_000);
  return {stop,closed:once(server,"close")};
}
