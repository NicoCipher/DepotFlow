// Hosted disposable #451 checkout test only. No registry access or daemon broker.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, rm, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { preparePg17ReadonlyPlan } from "./pg17-readonly-mount-plan.mjs";

const label="org.depotflow.pg17-fit";
const target="/etc/postgresql-custom/pgsodium_root.key";
const name=/^depotflow-pg17-ro-[a-f0-9]{16}$/;
const boot="exec docker-entrypoint.sh postgres -D /etc/postgresql";
const id=/^[a-f0-9]{64}$/;
const workRoot=/^\/home\/runner\/work\/_temp\/depotflow-launch-proof-[a-zA-Z0-9]{8}$/;

export function isolatedPg17Args(plan, work, nonce){
  assert.match(nonce,/^[a-f0-9]{16}$/);
  const resource="depotflow-pg17-ro-"+nonce, env=join(work,"pg17-fixture.env");
  const source=join(work,"pg17-sodium-fixture.key");
  assert.deepEqual(plan.args,["create","--pull","never","--network","none","--name",
    "depotflow-pg17-ro-mount-proof","--label","org.depotflow.scope=private-phone-pg17-ro-fixture",
    "--mount","type=bind,src="+source+",dst="+target+",readonly",plan.expectedImageId]);
  return {
    resource, env, source,
    args:["create","--pull","never","--network","none","--name",resource,
      "--label",label+"="+nonce,"--log-driver","none",
      "--env-file",env,"--mount","type=bind,src="+source+",dst="+target+",readonly",
      "--entrypoint","/bin/sh",plan.expectedImageId,"-ec",boot],
  };
}

export function verifyPg17BeforeStart(observed,{plan,source}){
  assert.deepEqual([observed.image,observed.network,observed.state,observed.logDriver],
    [plan.expectedImageId,"none","created","none"]);
  assert.equal(Object.keys(observed.ports??{}).length,0,"No published host port may exist");
  const binds=observed.mounts.filter(m=>m.Type==="bind");
  assert.equal(binds.length,1,"Only the synthetic key mount is allowed");
  const mounted=binds[0];
  assert.deepEqual([mounted.Source,mounted.Destination,mounted.RW],
    [source,target,false],"The actual staged synthetic bind must be read-only");
}

const diagnosticStatus = new Set(["created","running","exited","dead","restarting","removing","paused"]);
const diagnosticExit = new Set(["0","1","2","126","127","137","143"]);
const diagnosticProbe = new Set(["accepting","rejecting","no_response","unavailable"]);
const diagnosticTimeout = 1500;

const finalMarkerScript = [
  'lock=/var/lib/postgresql/data/postmaster.pid',
  'if [ ! -f "$lock" ] || [ -L "$lock" ]; then echo invalid_pidfile; exit; fi',
  'entry=$(head -c 512 "$lock" 2>/dev/null | head -n 2)',
  'case "$entry" in "$(printf "1\\n%s" /var/lib/postgresql/data)") ;; *) echo not_pid1; exit;; esac',
  'launcher=$(command -v postgres) || { echo unavailable; exit; }',
  'bin=$(readlink -f "$launcher" 2>/dev/null) || { echo unavailable; exit; }',
  'case "$bin" in /nix/store/*/bin/postgres) ;; *) echo unexpected_exe; exit;; esac',
  'exe=$(readlink -f /proc/1/exe 2>/dev/null) || { echo unavailable; exit; }',
  'case "$exe" in "$bin") echo final_direct;; "${bin%/*}/.postgres-wrapped") echo final_wrapped;; *) echo unexpected_exe;; esac',
].join("\n");

const finalDatabaseQuery = `begin read only;
select case when current_setting('server_version_num') = '170011'
  and current_database() = 'postgres' and session_user = 'postgres'
  and current_setting('listen_addresses') <> '' and not pg_is_in_recovery()
  and exists(select from pg_roles where rolname = 'postgres' and not rolsuper)
  and exists(select from pg_roles where rolname = 'supabase_admin' and rolsuper)
  then 'match' else 'mismatch' end;
rollback`;

export async function probePg17FinalMarker(exec){
  const raw=await exec(["/bin/sh","-c",finalMarkerScript]);
  const marker=["final_direct","final_wrapped","invalid_pidfile","not_pid1","unexpected_exe"].includes(raw)?raw:"unavailable";
  if(marker!=="final_direct"&&marker!=="final_wrapped")return {master:marker,db:"not_run"};
  const db=await exec(["psql","-XAtqw","-v","ON_ERROR_STOP=1","-h","/var/run/postgresql","-p","5432",
    "-U","postgres","-d","postgres","-c",finalDatabaseQuery]);
  return {master:marker,db:db==="match"||db==="mismatch"?db:"unavailable"};
}

export async function diagnosePg17ReadinessFailure({created,owned,docker}){
  const report={state:"blocked",exit:"unreadable",oom:"unreadable",pid:"not_run",socket:"not_run",tcp:"not_run",master:"not_run",db:"not_run"};
  if(typeof created!=="string"||!id.test(created))return report;

  let fields;
  try{
    if(await owned(diagnosticTimeout)!==created)return report;
    fields=(await docker(["inspect","--format",
      "{{.Id}} {{.HostConfig.NetworkMode}} {{.HostConfig.LogConfig.Type}} {{len .HostConfig.PortBindings}} {{.State.Status}} {{.State.ExitCode}} {{.State.OOMKilled}}",
      created],diagnosticTimeout)).split(" ");
  }catch{return report;}
  const [actualId,network,logDriver,portCount,status,exit,oom]=fields;
  if(fields.length!==7||actualId!==created||network!=="none"||logDriver!=="none"||portCount!=="0")return report;
  report.state=diagnosticStatus.has(status)?status:"unreadable";
  report.exit=diagnosticExit.has(exit)?exit:/^(?:0|[1-9][0-9]{0,2})$/u.test(exit)&&Number(exit)<=255?"other":"unreadable";
  report.oom=oom==="true"||oom==="false"?oom:"unreadable";
  if(status!=="running")return report;

  const exec=async(args)=>{
    try{return await docker(["exec","--user","postgres",created,...args],diagnosticTimeout);}
    catch{return undefined;}
  };
  const check=async(host)=>{
    // Discard in-container output; convert libpq's result to fixed words.
    const status=await exec(["/bin/sh","-c",
      'pg_isready -q -t 1 -h "$1" -p 5432 -U postgres -d postgres >/dev/null 2>&1; case $? in 0) echo accepting;; 1) echo rejecting;; 2) echo no_response;; *) echo unavailable;; esac',
      "depotflow-pg17-fit",host]);
    return diagnosticProbe.has(status)?status:"unavailable";
  };
  const [pid,socket,tcp]=await Promise.all([
    exec(["cat","/proc/1/comm"]),check("/var/run/postgresql"),check("127.0.0.1"),
  ]);
  report.pid=pid==="postgres"?"postgres":pid==="sh"||pid==="bash"||pid==="dash"||pid==="docker-entrypoi"?"wrapper":
    typeof pid==="string"&&/^[a-zA-Z0-9_.-]{1,15}$/u.test(pid)?"other":"unreadable";
  report.socket=socket;
  report.tcp=tcp;
  if(socket==="accepting"&&tcp==="accepting")Object.assign(report,await probePg17FinalMarker(exec));
  return report;
}

export async function checkPg17FitReadiness({exec,diagnose}){
  if(await exec(["cat","/proc/1/comm"])==="postgres"){
    await exec(["pg_isready","-q","-h","/var/run/postgresql","-U","postgres","-d","postgres"]);
    return true;
  }
  // A Nix wrapper may change Linux comm. Never accept another process based
  // on that name (or readiness alone); verify final PID1 on the exact owned
  // pinned container and its initialized local database instead.
  const report=await diagnose();
  return report.state==="running"&&report.socket==="accepting"&&report.tcp==="accepting"&&
    report.master==="final_wrapped"&&report.db==="match";
}

export async function handOffPrivatePg17({created,owned,docker,exec,syntheticPassword,onReady}){
  if(!id.test(created)||!/^[-_A-Za-z0-9]{32}$/u.test(syntheticPassword)||await owned()!==created)
    throw Error("Private PG17 integration refused an unowned anchor");
  const observed=await docker(["inspect","--format",
    "{{.Id}} {{.HostConfig.NetworkMode}} {{.HostConfig.LogConfig.Type}} {{len .HostConfig.PortBindings}} {{.State.Status}}",created],5_000);
  if(observed!==created+" none none 0 running"||await owned()!==created)
    throw Error("Private PG17 integration refused a non-isolated anchor");
  try{
    await onReady(Object.freeze({created,exec,syntheticPassword}));
  }catch{
    throw Error("Private PG17 integration check failed");
  }
}

export async function verifyHostedPg17ReadonlyFit({dir,image,call,onReady}){
  if(process.env.GITHUB_ACTIONS!=="true"||process.env.RUNNER_ENVIRONMENT!=="github-hosted"||
    process.env.CODESPACES==="true"||process.env.DEPOTFLOW_SETUP_STACK_SMOKE!=="DISPOSABLE_HOSTED_RUNNER_ONLY"||
    !workRoot.test(dir)||typeof call!=="function"||
    (onReady!==undefined&&(typeof onReady!=="function"||process.env.DEPOTFLOW_PG17_SYNTHETIC_CHILDREN!=="REVIEWED_ISOLATED_CHILDREN")))
    throw Error("Disposable cached PG17 fit test refused");
  const work=join(dir,"supabase-stage");
  const nonce=randomBytes(8).toString("hex");
  const resource="depotflow-pg17-ro-"+nonce, selector="label="+label+"="+nonce;
  let created, createRequested=false, dirMade=false, authFile, material;
  const docker=(args,timeout)=>call("docker",args,{timeout});
  const owned=async(timeout)=>{
    const values=(await docker(["ps","-aq","--no-trunc","--filter",selector],timeout)).split("\n").filter(Boolean);
    if(values.length>1||values.some(x=>!id.test(x)))throw Error("Disposable fit resource changed identity");
    return values[0];
  };
  try{
    assert.match(resource,name);
    assert.equal(await docker(["ps","-aq","--filter","name=^/"+resource+"$"]),"");
    assert.equal(await owned(),undefined);
    await mkdir(work,{mode:0o700});dirMade=true;
    const plan=await preparePg17ReadonlyPlan({work,image});
    const params=isolatedPg17Args(plan,work,nonce);
    authFile=params.env;material=params.source;
    const syntheticPassword=randomBytes(24).toString("base64url");
    await writeFile(authFile,[
      "POSTGRES_PASSWORD="+syntheticPassword,"PGPASSWORD="+syntheticPassword,
      // Preserve the inspected image default; its init hook creates the postgres login.
      "POSTGRES_DB=postgres","JWT_SECRET="+randomBytes(36).toString("base64url"),
      "JWT_EXP=3600","POSTGRES_HOST=/var/run/postgresql","",
    ].join("\n"),{flag:"wx",mode:0o600});
    createRequested=true;
    created=await docker(params.args,15_000);
    assert.match(created,id);
    assert.equal(await owned(),created);
    const fields=await docker(["inspect","--format",
      '{{.Image}} {{.HostConfig.NetworkMode}} {{.State.Status}} {{.HostConfig.LogConfig.Type}}',created]);
    const [actualImage,network,state,logDriver,extra]=fields.split(" ");
    assert.equal(extra,undefined);
    const [mounts,ports]=await Promise.all([
      docker(["inspect","--format","{{json .Mounts}}",created]),
      docker(["inspect","--format","{{json .HostConfig.PortBindings}}",created]),
    ]);
    verifyPg17BeforeStart({image:actualImage,network,state,logDriver,mounts:JSON.parse(mounts),ports:JSON.parse(ports)},
      {plan,source:material});
    assert.equal(await docker(["port",created]),"");
    await docker(["start",created],12_000);
    const exec=(args)=>docker(["exec","--user","postgres",created,...args],5_000);
    const diagnose=()=>diagnosePg17ReadinessFailure({created,owned,docker});
    const tryUntil=Date.now()+35_000;
    let ready=false;
    while(Date.now()<tryUntil&&!ready){
      try{
        ready=await checkPg17FitReadiness({exec,diagnose});
        if(!ready)throw Error("Postgres still initializing");
      }
      catch{await delay(400);}
    }
    if(!ready){
      const report=await diagnose();
      const summary=Object.entries(report).map(([key,value])=>key+"="+value).join(" ");
      console.error("PG17_FIT_READINESS_DIAGNOSTIC "+summary);
    }
    assert.equal(ready,true,"The disposable PG17 process did not become ready");
    const uid=await exec(["id","-u"]);
    assert.match(uid,/^[1-9][0-9]{0,8}$/);
    const digest=await exec(["sha256sum",target]);
    // Never print checksum material or a failed-match value in assertions.
    if(digest.split(/\s+/,1)[0]!==plan.expectedKeySha256)throw Error("Synthetic mounted key differs");
    const row=await exec(["psql","-XAtq","-v","ON_ERROR_STOP=1","-h","/var/run/postgresql","-U","postgres","-d","postgres",
      "-c","begin read only; select current_setting('server_version_num')::int/10000; rollback"]);
    assert.equal(row,"17");
    assert.equal(await docker(["port",created]),"");
    if(onReady)await handOffPrivatePg17({created,owned,docker,exec,syntheticPassword,onReady});
    console.log("PASS: exact cached PG17 used the synthetic read-only mount; local SQL and the non-root file check worked.");
  }finally{
    if(createRequested){
      let found=await owned();
      if(!created&&!found){
        for(let check=0;check<3&&!found;check++){await delay(300);found=await owned();}
      }
      if(found){
        if(created&&id.test(created)&&found!==created)throw Error("Disposable fit cleanup refused different resource");
        await docker(["rm","--force","--volumes",found],15_000);
      }
      assert.equal(await owned(),undefined,"Disposable fit resource was not removed");
    }
    if(dirMade){
      // Only the known files in this test-owned directory; never sweep the workspace.
      await rm(join(work,"pg17-sodium-fixture.key"),{force:true});
      await rm(join(work,"pg17-fixture.env"),{force:true});
      await rmdir(work);
    }
  }
}
