// Operator gate only. Importing does not invoke GitHub or start anything.
// The privileged launcher supplies the owner-observed UI receipt and a
// real revocation/shutdown callback before allowing any workload.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { constants, closeSync, fstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { privateAppOrigin } from "./private-app-origin.mjs";

const invoke=promisify(execFile);
const repo="NicoCipher/DepotFlow", owner="NicoCipher";
const ttl=10*60_000, uiFresh=2*60_000, sampleFresh=12_000;
const numeric=n=>Number.isSafeInteger(n)&&n>0;
const observed=(value,now,max)=>numeric(value)&&value<=now&&now-value<=max;
const sha=/^[0-9a-f]{40}$/;
const space=/^[a-z0-9](?:[a-z0-9-]{0,55}[a-z0-9])?$/;
const watchdog=/^[A-Za-z0-9][A-Za-z0-9_-]{7,100}$/;

export function normalizeOperatorReceipt(input,now){
  if(!numeric(now)||!input||input.kind!=="depotflow-one-device-enrollment-v1"||
    input.repo!==repo||input.creator!==owner||!sha.test(input.sha??"")||
    !space.test(input.workspace??"")||![input.workspaceId,input.creatorId,input.repositoryId].every(numeric)||
    input.startedFromState!=="Shutdown"||input.cores!==2||
    !observed(input.authorizedAt,now,uiFresh)||!numeric(input.cutoff)||
    input.cutoff<=now||input.cutoff-input.authorizedAt>ttl)return null;
  const b=input.billing,w=input.watchdog;
  const required=2*Math.ceil((input.cutoff-input.authorizedAt)/60_000)+2;
  if(!b||b.source!=="authenticated-owner-billing-ui"||b.product!=="Codespaces"||
    b.billableOwnerId!==input.creatorId||b.budgetCents!==0||b.usageBlocked!==true||
    b.noConcurrentWorkspace!==true||b.storageHeadroomConfirmed!==true||
    !Number.isSafeInteger(b.includedCoreMinutesRemaining)||b.includedCoreMinutesRemaining<required||
    !observed(b.observedAt,input.authorizedAt,uiFresh)||!observed(b.observedAt,now,uiFresh))return null;
  if(!w||w.outsideWorkspace!==true||w.workspaceId!==input.workspaceId||w.cutoff!==input.cutoff||
    !watchdog.test(w.armedReceipt??"")||!observed(w.armedAt,input.authorizedAt,uiFresh))return null;
  return Object.freeze({workspace:input.workspace,workspaceId:input.workspaceId,creatorId:input.creatorId,
    repositoryId:input.repositoryId,sha:input.sha,cutoff:input.cutoff});
}

export function compareObservedOperatorScope(pin,{user,workspace,ports,worktree,now}={}){
  if(!pin||!numeric(now)||now>=pin.cutoff||user?.login!==owner||user?.id!==pin.creatorId||
    workspace?.id!==pin.workspaceId||workspace?.name!==pin.workspace||workspace?.state!=="Available"||
    workspace?.owner?.id!==pin.creatorId||workspace?.owner?.login!==owner||
    workspace?.billable_owner?.id!==pin.creatorId||workspace?.billable_owner?.login!==owner||
    workspace?.repository?.full_name!==repo||workspace?.repository?.id!==pin.repositoryId||
    workspace?.machine?.cpus!==2||
    worktree?.sha!==pin.sha||worktree?.clean!==true)return null;
  try{
    const origin=privateAppOrigin(ports,pin.workspace,"running");
    return Object.freeze({origin,cutoff:pin.cutoff,sha:pin.sha,checkedAt:now});
  }catch{return null;}
}

export function createMonotonicEnrollmentLease(pin,{clock=Date.now,revoke}){
  if(typeof revoke!=="function"||!pin)throw Error("Missing independent operator shutdown");
  let live=null, ended=false;
  const close=()=>{
    if(ended)return;
    ended=true;live=null;
    // Caller owns bounded local cleanup and separate outside watchdog.
    void Promise.resolve().then(revoke).catch(()=>{});
  };
  return Object.freeze({
    refresh(observation){
      if(ended)return null;
      const next=compareObservedOperatorScope(pin,{...observation,now:clock()});
      if(!next){close();return null;}
      if(live&&next.checkedAt-live.checkedAt>=sampleFresh){close();return null;}
      live=next;
      return live;
    },
    admit(){
      const now=clock();
      if(!live||now>=pin.cutoff||!observed(live.checkedAt,now,sampleFresh-1)){close();return null;}
      return live;
    },
    close,
  });
}

function privateReceipt(path){
  if(typeof path!=="string"||!isAbsolute(path))throw Error("Invalid operator receipt");
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const stat=fstatSync(fd);
    if(!stat.isFile()||stat.uid!==process.getuid()||(stat.mode&0o777)!==0o600||stat.size<1||stat.size>4096)
      throw Error("Invalid operator receipt");
    const bytes=Buffer.alloc(stat.size+1);
    let n=0;
    while(n<bytes.length){
      const read=readSync(fd,bytes,n,bytes.length-n,null);
      if(!read)break;
      n+=read;
    }
    if(n!==stat.size)throw Error("Invalid operator receipt");
    return JSON.parse(bytes.subarray(0,n).toString("utf8"));
  }finally{closeSync(fd);}
}

// Management evidence is not obtained via mutable app/worktree PATH.
function fixedSystemProgram(name){
  for(const parent of ["/usr/bin","/usr/local/bin"]){
    try{
      const path=realpathSync(parent+"/"+name), file=statSync(path);
      if(file.uid!==0||!file.isFile()||(file.mode&0o022)!==0||(file.mode&0o111)===0)continue;
      if(!/^\/usr\/(?:local\/)?bin\/[A-Za-z0-9._-]+$/.test(path))continue;
      let safe=true;
      for(let dir=dirname(path);;dir=dirname(dir)){
        const info=statSync(dir);
        if(info.uid!==0||!info.isDirectory()||(info.mode&0o022)!==0){safe=false;break;}
        if(dir==="/")break;
      }
      if(safe)return path;
    }catch{}
  }
  throw Error("Untrusted operator management executable");
}

// Only the privileged local supervisor may call this. Neither an app nor
// browser can control receiptPath or cwd. The existing supervisor's GitHub
// credentials are never passed to the enrollment process.
export async function openReviewedOperatorEnrollmentGate({receiptPath,cwd,revoke}){
  const pin=normalizeOperatorReceipt(privateReceipt(receiptPath),Date.now());
  if(!pin||typeof cwd!=="string"||!isAbsolute(cwd)||process.env.CODESPACES!=="true"||
    process.env.CODESPACE_NAME!==pin.workspace||process.env.GITHUB_REPOSITORY!==repo||
    process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN!=="app.github.dev"||
    process.env.GITHUB_ACTIONS==="true")throw Error("Operator enrollment preflight refused");
  const bins={gh:fixedSystemProgram("gh"),git:fixedSystemProgram("git")};
  const lease=createMonotonicEnrollmentLease(pin,{revoke});
  const read=async(tool,args)=>{
    const env={...process.env,GH_HOST:"github.com",GH_PROMPT_DISABLED:"1",GH_DEBUG:"",GIT_OPTIONAL_LOCKS:"0",GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"/dev/null"};
    const {stdout}=await invoke(bins[tool],args,{cwd,env,timeout:5_000,encoding:"utf8",maxBuffer:128*1024});
    return stdout.trim();
  };
  const observe=async()=>{
    // Real authenticated management reads, never browser-provided metadata.
    const [user,workspace,ports,head,status,remote]=await Promise.all([
      read("gh",["api","--hostname","github.com","user"]),
      read("gh",["api","--hostname","github.com","user/codespaces/"+pin.workspace]),
      read("gh",["codespace","ports","--codespace",pin.workspace,"--json","browseUrl,sourcePort,visibility"]),
      read("git",["rev-parse","HEAD"]),read("git",["status","--porcelain","--untracked-files=all"]),
      read("git",["remote","get-url","origin"]),
    ]);
    const allowed=["https://github.com/NicoCipher/DepotFlow","https://github.com/NicoCipher/DepotFlow.git","git@github.com:NicoCipher/DepotFlow.git"];
    return lease.refresh({user:JSON.parse(user),workspace:JSON.parse(workspace),ports,
      worktree:{sha:head,clean:status===""&&allowed.includes(remote)}});
  };
  let timer, disarmed=false;
  const stop=()=>{
    disarmed=true;clearTimeout(timer);lease.close();
  };
  const refresh=async()=>{
    if(disarmed)return;
    try{if(!await observe()){stop();return;}}catch{stop();return;}
    if(!disarmed)timer=setTimeout(()=>void refresh(),4000);
  };
  await refresh();
  if(!lease.admit())throw Error("Operator enrollment preflight refused");
  return Object.freeze({initial:lease.admit(),admit:lease.admit,stop});
}
