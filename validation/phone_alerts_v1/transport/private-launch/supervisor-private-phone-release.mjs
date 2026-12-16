// Local supervisor only. A receipt alone does not trigger a send; invoke the one-shot action explicitly.
import { randomBytes } from "node:crypto";
import { constants,closeSync,fstatSync,lstatSync,openSync,readSync,realpathSync,unlinkSync } from "node:fs";
import { dirname,isAbsolute,join } from "node:path";
import { PRIVATE_PILOT_MAIL_MODE,isPrivatePilotVapidSubject } from "../private-pilot-vapid-contact.mjs";

const maxBytes=4096, freshness=60_000;
const sha=/^[a-f0-9]{40}$/u, nonce=/^[a-f0-9]{48}$/u;
const origin=/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,55}[a-z0-9])?-3167\.app\.github\.dev$/u;
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
const no=()=>Error("Private alert authorization refused");
const validTime=(n)=>Number.isSafeInteger(n)&&n>0;
const fresh=(t,now)=>validTime(t)&&validTime(now)&&t<=now&&now-t<=freshness;
const ownsDir=(x,uid)=>x.isDirectory()&&x.uid===uid&&(x.mode&0o777)===0o700;
const ownsFile=(x,uid)=>x.isFile()&&x.uid===uid&&(x.mode&0o777)===0o600&&x.nlink===1;
const equalsKeys=(x,names)=>x&&typeof x==="object"&&!Array.isArray(x)&&
  Object.keys(x).sort().join(",")===[...names].sort().join(",");

export function privateSupervisorReceipt(path,{consume=false,uid=process.getuid()}={}){
  if(typeof path!=="string"||!isAbsolute(path)||!Number.isInteger(uid)||uid<=0)throw no();
  const parent=dirname(path), dir=lstatSync(parent);
  if(realpathSync(parent)!==parent||!ownsDir(dir,uid))throw no();
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const bytes=Buffer.alloc(maxBytes+1);
  try{
    const file=fstatSync(fd);
    if(!ownsFile(file,uid)||file.size<1||file.size>maxBytes)throw no();
    let count=0;
    while(count<bytes.length){
      const n=readSync(fd,bytes,count,bytes.length-count,null);
      if(!n)break;
      count+=n;
    }
    const end=fstatSync(fd), named=lstatSync(path), after=lstatSync(parent);
    if(count!==file.size||count!==end.size||end.mtimeMs!==file.mtimeMs||end.ctimeMs!==file.ctimeMs||
      !ownsFile(end,uid)||!ownsFile(named,uid)||!same(file,named)||!ownsDir(after,uid)||!same(dir,after)||
      realpathSync(parent)!==parent)throw no();
    if(consume)unlinkSync(path);
    return JSON.parse(bytes.subarray(0,count).toString("utf8"));
  }finally{bytes.fill(0);closeSync(fd);}
}

function expected(exact){
  return exact&&origin.test(exact.origin??"")&&sha.test(exact.sha??"")&&validTime(exact.cutoff);
}
function match(plan,exact){
  return expected(exact)&&plan.origin===exact.origin&&plan.sha===exact.sha&&plan.cutoff===exact.cutoff;
}
export function validatePrivateAlertPlan(raw,exact,now){
  if(!equalsKeys(raw,["kind","origin","sha","cutoff","approvedAt","reviewedContact","contactMode","contactIsApprovedPublic",
    "explicitOwnerPilotApproval","oneAndroid","noWalnik","noCost"])||
    raw.kind!=="depotflow-private-android-send-plan-v1"||!match(raw,exact)||raw.cutoff<=now||raw.cutoff-now>10*60_000||
    !fresh(raw.approvedAt,now)||raw.oneAndroid!==true||raw.noWalnik!==true||raw.noCost!==true||
    raw.explicitOwnerPilotApproval!==true||raw.contactIsApprovedPublic!==true||
    !isPrivatePilotVapidSubject(raw.reviewedContact,raw.contactMode)||
    (raw.contactMode===PRIVATE_PILOT_MAIL_MODE&&(/\.(?:test|invalid|localhost|example)$/iu.test(raw.reviewedContact)||
      /@example\.(?:com|org|net)$/iu.test(raw.reviewedContact))))throw no();
  return Object.freeze({origin:raw.origin,sha:raw.sha,cutoff:raw.cutoff,reviewedContact:raw.reviewedContact,contactMode:raw.contactMode});
}

export function openExplicitPrivateAlertGate({plan,lease,privateDir,clock=Date.now,
  readReceipt=privateSupervisorReceipt,random=()=>randomBytes(24).toString("hex")}){
  const live=()=>{const exact=lease.admit(), now=clock();return match(plan,exact)&&validTime(now)&&plan.cutoff>now;};
  if(typeof privateDir!=="string"||!isAbsolute(privateDir)||!live())throw no();
  const challenge=random();
  if(typeof challenge!=="string"||!nonce.test(challenge))throw no();
  const review=Object.freeze({kind:"depotflow-private-android-send-release-v1",
    origin:plan.origin,sha:plan.sha,cutoff:plan.cutoff,challenge});
  const receiptPath=join(privateDir,"one-alert-release.json");
  let invoked=false,releasedUntil=0;
  return Object.freeze({
    review,receiptPath,
    maySend:()=>releasedUntil>clock()&&live(),
    async authorizeOne({origin:requested,cutoff}={}){
      if(invoked)return false;
      invoked=true;
      if(requested!==plan.origin||cutoff!==plan.cutoff||!live())return false;
      try{
        const observed=await readReceipt(receiptPath,{consume:true}), now=clock();
        if(!equalsKeys(observed,["kind","origin","sha","cutoff","challenge","confirmedAt","ownerAskedToSend",
          "exactAndroidEnrolled","siteTabClosed"])||!match(observed,plan)||observed.kind!==review.kind||
          observed.challenge!==challenge||observed.ownerAskedToSend!==true||observed.exactAndroidEnrolled!==true||
          observed.siteTabClosed!==true||!fresh(observed.confirmedAt,now)||!live())return false;
        releasedUntil=Math.min(plan.cutoff,observed.confirmedAt+freshness);
        return releasedUntil>now;
      }catch{return false;}
    },
  });
}
