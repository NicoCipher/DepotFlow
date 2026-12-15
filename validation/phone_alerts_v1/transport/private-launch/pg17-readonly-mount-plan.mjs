// Test-only plan for DepotFlow #451, exact 847e23f. Never runs Docker.
import { constants as FS } from "node:fs";
import * as nativeFs from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";

const workDir=/^(?:\/tmp\/depotflow-phone-operator-[A-Za-z0-9]{6}|\/home\/runner\/work\/_temp\/depotflow-launch-proof-[A-Za-z0-9]{8})\/supabase-stage$/;
const postgresDst="/etc/postgresql-custom/pgsodium_root.key";
const postgresTag="public.ecr.aws/supabase/postgres:17.11.0.002";
const postgresRef="public.ecr.aws/supabase/postgres@sha256:0450166354dc9c1d25f0322ac8b580774d4fb0184d2b087f6e4fe9499c66cf53";
const sha256Id=/^sha256:[a-f0-9]{64}$/;
const scope="private-phone-pg17-ro-fixture";

// This deterministic canary is never a usable secret outside a synthetic test.
const syntheticKey=Buffer.from("b9421f3e2719dcec6f3423942406a24173ee4c89f1dac818fe3acbb3c7680f1a","ascii");
const keyChecksum=()=>createHash("sha256").update(syntheticKey).digest("hex");
const refuse=()=>new Error("Unverified private PG17 read-only mount fixture");
const isPrivateDir=(x,uid)=>Boolean(x?.isDirectory()&&x.uid===uid&&(x.mode&0o077)===0);
const expectedBootstrapUser=x=>{
  const env=x?.Config?.Env;
  if(!Array.isArray(env))return false;
  const declared=env.filter(value=>typeof value==="string"&&/^POSTGRES_USER(?:=|$)/u.test(value));
  return declared.length===1&&declared[0]==="POSTGRES_USER=supabase_admin";
};
const isPinnedImage=x=>Boolean(x&&sha256Id.test(x.Id)&&x.Os==="linux"&&x.Architecture==="amd64"&&
  Array.isArray(x.RepoTags)&&x.RepoTags.includes(postgresTag)&&
  Array.isArray(x.RepoDigests)&&x.RepoDigests.includes(postgresRef)&&expectedBootstrapUser(x));

export async function preparePg17ReadonlyPlan({work, image, sys=nativeFs, uid=process.getuid()}){
  if(!workDir.test(work)||!isPinnedImage(image)||!Number.isSafeInteger(uid)||uid<0)throw refuse();
  const end=await sys.realpath(work), parent=await sys.lstat(work);
  if(end!==work||!isPrivateDir(parent,uid))throw refuse();
  const src=join(work,"pg17-sodium-fixture.key");
  // Set 0644 only after writing; the owner-only parent protects the source.
  // The image's PostgreSQL user can then read it through the read-only bind.
  const fd=await sys.open(src,FS.O_NOFOLLOW|FS.O_CREAT|FS.O_EXCL|FS.O_WRONLY,0o600);
  try{
    await fd.writeFile(syntheticKey);
    await fd.chmod(0o644);
    const made=await fd.stat(), path=await sys.lstat(src);
    if(!made.isFile()||!path.isFile()||made.uid!==uid||made.nlink!==1||
      made.size!==syntheticKey.length||(made.mode&0o777)!==0o644||
      path.ino!==made.ino||path.dev!==made.dev||await sys.realpath(src)!==src)throw refuse();
  }finally{await fd.close();}
  const still=await sys.lstat(work);
  if(!isPrivateDir(still,uid)||still.dev!==parent.dev||still.ino!==parent.ino)throw refuse();
  // This is a plan, not a launcher. No exec/spawn, host port, daemon socket,
  // archive permission, customer data, role, Auth credential, or provider.
  return Object.freeze({
    args:Object.freeze(["create","--pull","never","--network","none",
      "--name","depotflow-pg17-ro-mount-proof","--label","org.depotflow.scope="+scope,
      "--mount","type=bind,src="+src+",dst="+postgresDst+",readonly",image.Id]),
    containerDestination:postgresDst,
    expectedImageId:image.Id,
    expectedKeySha256:keyChecksum(),
  });
};
