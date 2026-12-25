// Strict static categories; never preserve errno messages, TLS certificate
// details, request URLs, syscall destinations, stack, or unrecognized codes.
const groups = {
  dns: ["ENOTFOUND","EAI_AGAIN","EAI_FAIL","ENODATA"],
  tls_trust: [
    "UNABLE_TO_VERIFY_LEAF_SIGNATURE","UNABLE_TO_GET_ISSUER_CERT",
    "UNABLE_TO_GET_ISSUER_CERT_LOCALLY","SELF_SIGNED_CERT_IN_CHAIN",
    "DEPTH_ZERO_SELF_SIGNED_CERT","CERT_HAS_EXPIRED","CERT_NOT_YET_VALID",
    "CERT_REVOKED","INVALID_CA","CERT_SIGNATURE_FAILURE",
  ],
  tls_identity: ["ERR_TLS_CERT_ALTNAME_INVALID"],
  tls_handshake: [
    "ERR_TLS_HANDSHAKE_TIMEOUT","ERR_SSL_WRONG_VERSION_NUMBER",
    "ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION","ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE",
    "ERR_SSL_UNSUPPORTED_PROTOCOL",
  ],
  connect: [
    "ECONNREFUSED","ETIMEDOUT","ECONNRESET","EHOSTUNREACH","ENETUNREACH",
    "ENETDOWN","EPIPE","UND_ERR_CONNECT_TIMEOUT",
  ],
  permission: ["EACCES","EPERM"],
};
const known = new Map(Object.entries(groups).flatMap(([category,codes])=>codes.map(code=>[code,category])));
function networkDiagnostic(error) {
  const seen=new Set(), found=[];
  function visit(value,depth) {
    if(!value||typeof value!=="object"||seen.has(value)||depth>2||found.length>=4)return;
    seen.add(value);
    // Native Node network errors use code. Never read message, stack, cert or URL.
    try {
      const code=value.code;
      if(typeof code==="string"&&known.has(code)&&!found.some(x=>x.code===code))
        found.push({category:known.get(code),code});
      if(value.cause)visit(value.cause,depth+1);
      if(Array.isArray(value.errors))for(const nested of value.errors.slice(0,4))visit(nested,depth+1);
    }catch{/* Do not leak getters or arbitrary thrown values. */}
  }
  visit(error,0);
  return found.length?found:[{category:"unknown",code:"OTHER"}];
}
function safeDiagnostic(value) {
  return value&&typeof value==="object"&&typeof value.code==="string"&&known.has(value.code)&&known.get(value.code)===value.category
    ? {category:value.category,code:value.code}
    : {category:"unknown",code:"OTHER"};
}
module.exports={networkDiagnostic,safeDiagnostic};
