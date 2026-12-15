import { lstatSync, realpathSync, statSync } from "node:fs";
import { dirname } from "node:path";
const bins=["/usr/bin","/usr/local/bin"];
const allowed=new Set(["docker","git","gh","npm","tar","ss","psql"]);
function safe(path){
  const value=realpathSync(path), file=statSync(value);
  if(!value.startsWith("/usr/")||file.uid!==0||!file.isFile()||(file.mode&0o022)!==0||(file.mode&0o111)===0)
    throw Error("Untrusted private operator executable");
  for(let dir=dirname(value);;dir=dirname(dir)){
    const info=lstatSync(dir);
    if(info.uid!==0||!info.isDirectory()||(info.mode&0o022)!==0)throw Error("Untrusted private operator executable path");
    if(dir==="/")break;
  }
  return value;
}
export function exactOperatorProgram(name){
  if(!allowed.has(name))throw Error("Unknown private operator executable");
  const candidates=bins.map(dir=>dir+"/"+name);
  // Debian's pg_wrapper shares its behavior with caller env/config. Use
  // the exact native client instead, never a workspace PATH executable.
  if(name==="psql")candidates.splice(0,candidates.length,
    "/usr/lib/postgresql/17/bin/psql","/usr/lib/postgresql/16/bin/psql");
  for(const candidate of candidates){try{return safe(candidate);}catch{}}
  throw Error("Required trusted private operator executable missing");
}
export function exactOperatorBinary(path){return safe(path);}
export function localOperatorDockerEnv(home){
  const socket=lstatSync("/var/run/docker.sock");
  if(!socket.isSocket()||socket.uid!==0||(socket.mode&0o002)!==0)throw Error("Untrusted private Docker socket");
  return {PATH:"/usr/local/bin:/usr/bin:/bin",HOME:home,
    DOCKER_HOST:"unix:///var/run/docker.sock",DOCKER_CONFIG:home+"/.docker"};
}
