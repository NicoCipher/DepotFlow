// Private sender boundary. No network starts at import or until an authorized dispatch .end().
import { Resolver } from "node:dns/promises";
import { EventEmitter } from "node:events";
import { request as requestHttps } from "node:https";
import { isIPv4 } from "node:net";

const host="fcm.googleapis.com";
const pathRe=/^\/fcm\/send\/[A-Za-z0-9_:-]{16,320}$/u;
const headerKeys=["authorization","content-encoding","content-length","content-type","ttl","urgency"];
const byteLimit=4096;
const no=()=>Error("Private alert transport refused");

export function isPilotPublicIPv4(ip){
  if(typeof ip!=="string"||!isIPv4(ip))return false;
  const [a,b,c]=ip.split(".").map(Number);
  return !(a===0||a===10||a===127||a>=224||
    a===100&&b>=64&&b<=127||a===169&&b===254||a===172&&b>=16&&b<=31||
    a===192&&(b===168||b===0&&(c===0||c===2)||b===88&&c===99)||
    a===198&&(b===18||b===19||b===51&&c===100)||
    a===203&&b===0&&c===113);
}
async function resolveProvider(){
  const resolver=new Resolver({timeout:700,tries:1});
  const timer=setTimeout(()=>resolver.cancel(),900);
  try{return await resolver.resolve4(host);}
  finally{clearTimeout(timer);}
}
function expected(options,body){
  if(!options||options.protocol!=="https:"||options.hostname!==host||options.servername!==host||
    options.port!==443||options.method!=="POST"||options.agent!==false||options.rejectUnauthorized!==true||
    typeof options.path!=="string"||!pathRe.test(options.path)||/[\r\n]/u.test(options.path)||!(options.signal instanceof AbortSignal)||
    !Buffer.isBuffer(body)||body.length<1||body.length>byteLimit)return false;
  const h=options.headers;
  return h&&Object.keys(h).sort().join(",")===headerKeys.join(",")&&h["content-encoding"]==="aes128gcm"&&
    h["content-type"]==="application/octet-stream"&&h.ttl==="60"&&h.urgency==="normal"&&
    h["content-length"]===String(body.length)&&typeof h.authorization==="string"&&h.authorization.length<=1100&&
    /^vapid t=[A-Za-z0-9_.-]+, k=[A-Za-z0-9_-]+$/u.test(h.authorization)&&!/[\r\n]/u.test(h.authorization);
}
function waitResult(promise, ms, signal) {
  let timer, abort;
  const ceiling=new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(no()),ms);
    abort=()=>reject(no());
    if(signal.aborted)abort();
    else signal.addEventListener("abort",abort,{once:true});
  });
  return Promise.race([promise,ceiling]).finally(()=>{
    clearTimeout(timer);signal.removeEventListener("abort",abort);
  });
}

// Node request-compatible subset used by exact #429. Independent direct TLS only; caller options
// are re-built, never forwarded. The App/process handling enrollment never receives this capability.
export function createPrivateFcmRequest({isStillAuthorized,lifetime,resolve=resolveProvider,https=requestHttps}={}){
  if(![isStillAuthorized,resolve,https].every(x=>typeof x==="function")||!(lifetime instanceof AbortSignal))throw no();
  let admitted=false;
  return function request(options,respond){
    const handle=new EventEmitter();
    let ended=false,completed=false,native;
    const fail=()=>{
      if(completed)return;
      completed=true;native?.destroy();
      handle.emit("error",no());
    };
    handle.end=input=>{
      if(ended)return handle;
      ended=true;
      if(typeof respond!=="function"||admitted||!expected(options,input)||options.signal.aborted){
        queueMicrotask(fail);return handle;
      }
      admitted=true;
      const headers={...options.headers}, path=options.path, body=Buffer.from(input);
      const signal=AbortSignal.any([options.signal,lifetime,AbortSignal.timeout(4800)]);
      const abort=()=>fail();
      const cleanup=()=>signal.removeEventListener("abort",abort);
      void Promise.resolve().then(async()=>{
        if(signal.aborted||isStillAuthorized()!==true)throw no();
        const answers=await waitResult(Promise.resolve(resolve(host)),1000,signal);
        if(!Array.isArray(answers)||answers.length===0||answers.length>8||
          !answers.every(isPilotPublicIPv4)||new Set(answers).size!==answers.length)throw no();
        const address=answers[0];
        if(signal.aborted||isStillAuthorized()!==true)throw no();
        signal.addEventListener("abort",abort,{once:true});
        native=https({protocol:"https:",hostname:host,servername:host,port:443,method:"POST",
          path,headers,agent:false,rejectUnauthorized:true,minVersion:"TLSv1.2",family:4,autoSelectFamily:false,
          signal,lookup(name,opt,callback){
            if(name!==host){callback(no());return;}
            // Do not call DNS again. A request can use only the one reviewed address.
            if(opt?.all)callback(null,[{address,family:4}]);
            else callback(null,address,4);
          }},res=>{
          cleanup();
          if(completed){res.destroy();return;}
          if(res.socket?.authorized!==true||
            ![address,"::ffff:"+address].includes(res.socket?.remoteAddress)){
            res.destroy();fail();return;
          }
          // #429 checks only status and destroys response. No retry or redirect path here.
          completed=true;respond(res);
        });
        native.once("error",()=>{cleanup();fail();});
        native.end(body);
      }).catch(()=>{cleanup();fail();});
      return handle;
    };
    return handle;
  };
}
