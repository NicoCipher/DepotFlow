// Runner-only guard. No current project secrets are included in this file.
const fs = require("node:fs");
const net = require("node:net");
const tls = require("node:tls");
const dns = require("node:dns");
const https = require("node:https");
const http = require("node:http");
const { dsnCoordinates, permittedPost } = require("./egress-policy.cjs");
const { networkDiagnostic } = require("./diagnostics.cjs");
const expected = dsnCoordinates(process.env.DEPOTFLOW_SENTRY_DSN, process.env.DF_EXPECTED_PROJECT);
const proof = process.env.DF_ATTEMPT_PROOF;
const flag = process.env.DF_POST_ONCE;
let authorized = false;
function append(kind, status) {
  const validStatus=typeof status==="number"&&Number.isInteger(status)&&status>=100&&status<=599;
  fs.appendFileSync(proof, JSON.stringify({ kind, ...(validStatus?{status}:{}) })+"\n",{mode:0o600});
}
function noteNetworkFailure(error) {
  const diagnostic=networkDiagnostic(error);
  fs.appendFileSync(proof,JSON.stringify({kind:"ingest_outcome_uncertain",diagnostic})+"\n",{mode:0o600});
}
function deny() { append("blocked"); throw new Error("Disposable egress guard denied a request"); }
const local = host => ["127.0.0.1","::1","localhost"].includes(host);
const num = port => Number(port);
const localPort = port => [43127,43128].includes(num(port));
function allowDns(host) {
  if (!local(host) && !(authorized && host===expected.host)) deny();
}
const originalHttpsRequest = https.request;
https.request = function(options, callback) {
  if (!permittedPost(options,expected) || authorized) return deny();
  // Across every worker/process, the one authorized POST is non-reusable.
  try { fs.closeSync(fs.openSync(flag,"wx",0o600)); } catch { return deny(); }
  authorized = true;
  append("ingest_post_attempt");
  try {
    const req=originalHttpsRequest.call(this,options,res=>{
      append("ingest_http_status",res.statusCode);
      if (callback) callback(res);
    });
    req.once("error",noteNetworkFailure);
    return req;
  } catch(error) { noteNetworkFailure(error); throw new Error("Single ingest attempt outcome uncertain"); }
};
const originalHttpRequest = http.request;
http.request = function(...args) {
  let opts=args[0];
  if(typeof opts==="string" || opts instanceof URL) {
    let u;try{u=new URL(opts);}catch{return deny();}
    opts={hostname:u.hostname,port:u.port,protocol:u.protocol,...(typeof args[1]==="object"?args[1]:{})};
  }
  if (!opts || !local(opts.hostname??opts.host) || !localPort(opts.port)) return deny();
  return originalHttpRequest.apply(this,args);
};
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  let opts=args[0];
  if(Array.isArray(opts)) opts=opts[0];
  if(typeof opts==="number") opts={port:opts,host:typeof args[1]==="string"?args[1]:"localhost"};
  // Filesystem Unix-domain sockets are local IPC; all TCP destinations must be explicit.
  if(typeof opts==="string" || (typeof opts?.path==="string" && opts.port===undefined && opts.host===undefined && opts.hostname===undefined)) return connect.apply(this,args);
  const host=opts?.host??opts?.hostname;
  if(!(local(host)&&localPort(opts?.port)) && !(authorized&&host===expected.host&&num(opts?.port)===443)) return deny();
  return connect.apply(this,args);
};
const tlsConnect = tls.connect;
tls.connect = function(...args) {
  const opts=typeof args[0]==="object"?args[0]:typeof args[2]==="object"?{...args[2],port:args[0],host:args[1]}:undefined;
  if(!authorized || !opts || (opts.servername??opts.host)!==expected.host ||
     num(opts.port)!==443 || opts.rejectUnauthorized===false) return deny();
  return tlsConnect.apply(this,args);
};
const lookup=dns.lookup;
dns.lookup=function(host,...args){allowDns(host);return lookup.call(this,host,...args);};
const lookupPromise=dns.promises.lookup;
dns.promises.lookup=async function(host,...args){allowDns(host);return lookupPromise.call(this,host,...args);};
for(const method of ["resolve","resolve4","resolve6","resolveAny","resolveCname","resolveMx","resolveNs","resolvePtr","resolveSoa","resolveSrv","resolveTxt"]) {
  const fn=dns[method];if(typeof fn==="function")dns[method]=function(host,...args){allowDns(host);return fn.call(this,host,...args);};
  const pfn=dns.promises[method];if(typeof pfn==="function")dns.promises[method]=async function(host,...args){allowDns(host);return pfn.call(this,host,...args);};
}
