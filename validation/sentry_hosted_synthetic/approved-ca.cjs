const fs=require("node:fs");
const path=require("node:path");
const {createHash,X509Certificate}=require("node:crypto");
// This is only the optional separately approved trust file; it cannot be
// obtained from environment defaults or selected by this runner. Byte pin
// plus PEM-only parse prevents accidental ingestion of a key or other data.
function verifiedCaBytes(file,sha256) {
  if(typeof file!=="string"||!path.isAbsolute(file)||!/^[a-f0-9]{64}$/.test(sha256))throw new Error("CA input not approved");
  const resolved=fs.realpathSync(file);
  const stat=fs.statSync(resolved);
  if(!stat.isFile()||stat.size<1||stat.size>1_048_576)throw new Error("CA file invalid");
  const bytes=fs.readFileSync(resolved);
  if(bytes.length!==stat.size||createHash("sha256").update(bytes).digest("hex")!==sha256)throw new Error("CA hash mismatch");
  const text=bytes.toString("ascii");
  if(!Buffer.from(text,"ascii").equals(bytes))throw new Error("CA file invalid");
  const pattern=/-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----/g;
  const pem=text.match(pattern)??[];
  if(!pem.length||pem.length>256||text.replace(pattern,"").trim()!=="")throw new Error("CA file invalid");
  for(const block of pem) if(!new X509Certificate(block).ca)throw new Error("CA non-authority certificate");
  return bytes;
}
function pinCa(file,sha256,output) {
  const bytes=verifiedCaBytes(file,sha256);
  fs.writeFileSync(output,bytes,{flag:"wx",mode:0o600});
  return output;
}
module.exports={verifiedCaBytes,pinCa};
