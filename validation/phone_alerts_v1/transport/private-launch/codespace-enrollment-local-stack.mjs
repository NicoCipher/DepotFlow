// Private isolated Supabase bootstrap for the one-device artifact only.
// Reuses the reviewed loopback project config and original migrations.
import { mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const project="depotflow-private-android-setup", network="depotflow-private-android-setup-network";
const apiPort="127.0.0.1:54321",dbPort="127.0.0.1:54322";
const named=/^supabase_[a-z0-9_-]+_depotflow-private-android-setup$/;
const excluded="storage-api,realtime,imgproxy,edge-runtime,logflare,vector,studio,postgres-meta,mailpit";
export async function preparePilotLocalStack({state,localDb,call}){
  const work=join(state.dir,"supabase-stage"), conf=join(work,"supabase");
  const cli=await realpath("/usr/local/bin/supabase");
  const owner=await stat(cli);
  if(!/^(?:\/usr\/bin|\/usr\/local\/bin)\/supabase(?:-[0-9.]+)?$/.test(cli)||
    !owner.isFile()||owner.uid!==0||(owner.mode&0o022)!==0||
    await call(cli,["--version"])!=="2.119.0")throw Error("Approved offline Supabase CLI unavailable");
  const socket=await call("ss",["-ltnH"]);
  if(/:(?:3167|5432[0-9])(?:\s|$)/m.test(socket))throw Error("Local preview listener already exists");
  const names=(await call("docker",["ps","-a","--format","{{.Names}}"])).split("\n");
  const volumes=(await call("docker",["volume","ls","--format","{{.Name}}"])).split("\n");
  const networks=(await call("docker",["network","ls","--format","{{.Name}}"])).split("\n");
  if([...names,...volumes].some(x=>named.test(x))||networks.includes(network))throw Error("Existing disposable resources overlap");
  await mkdir(conf,{recursive:true,mode:0o700});
  const configPath=join(conf,"config.toml");
  const original=await readFile(join(state.source,"supabase/tests/business-browser/config.toml"),"utf8");
  const projectAnchor='project_id = "depotflow-business-browser-ci"';
  if(original.split(projectAnchor).length!==2)throw Error("Disposable local config moved");
  await writeFile(configPath,original.replace(projectAnchor,'project_id = "'+project+'"'),{mode:0o600});
  const version=(await call("docker",["version","--format","{{.Server.Version}}"]));
  if(!/^(?:2[8-9]|[3-9][0-9])[.]/.test(version))throw Error("Docker isolated bridge unavailable");
  const args=action=>[...action,"--network-id",network];
  const cleanup=async()=>{
    // Stop only the exact project if this invocation created its labelled network.
    const found=await call("docker",["network","inspect","--format",'{{index .Labels "org.depotflow.scope"}}',network],
      {independent:true}).catch(()=>null);
    if(found!=="private-phone-one-device")return;
    await call(cli,args(["stop","--no-backup"]),{cwd:work,independent:true,timeout:35_000}).catch(()=>{});
    await call("docker",["network","rm",network],{independent:true}).catch(()=>{});
    if((await call("docker",["ps","-a","--format","{{.Names}}"],{independent:true})).split("\n").some(x=>named.test(x)))
      throw Error("Disposable project stop could not be verified");
  };
  // Explicitly require and verify the pre-staged image list independently
  // before CLI can run. Supabase CLI does not expose a supported no-pull flag.
  // Refuse rather than fall through into a mutable registry or missing dependency.
  const images=await readFile("/usr/local/share/depotflow-phone-pilot/offline-images.txt","utf8");
  const tags=images.trim().split("\n");
  if(tags.length<4||tags.length>16||new Set(tags).size!==tags.length||
    tags.some(line=>!/^public[.]ecr[.]aws\/supabase\/(?:postgres|gotrue|postgrest|kong|supavisor):[A-Za-z0-9.-]+ sha256:[a-f0-9]{64}$/.test(line)))
    throw Error("Exact offline Supabase images not staged");
  for(const line of tags){
    const [tag,id]=line.split(" ");
    if(await call("docker",["image","inspect","--format","{{.Id}}",tag])!==id)
      throw Error("Exact offline Supabase images not staged");
  }
  try{
    await call("docker",["network","create","--driver","bridge","--opt","com.docker.network.bridge.host_binding_ipv4=127.0.0.1",
      "--label","org.depotflow.scope=private-phone-one-device",network]);
    await call(cli,args(["start","-x",excluded]),{cwd:work,timeout:105_000});
    const containers=(await call("docker",["ps","--filter","network="+network,"--format","{{.Names}}"])).split("\n");
    if(containers.length<4||containers.some(x=>!named.test(x)))throw Error("Separate test stack identity mismatch");
    for(const name of containers){
      const bound=await call("docker",["port",name]);
      if(bound&&bound.split("\n").some(x=>!/ -> 127[.]0[.]0[.]1:[0-9]+$/.test(x)))throw Error("Non-loopback Supabase listener");
      if(name==="supabase_kong_"+project&&!bound.includes(" -> "+apiPort))throw Error("Local Auth listener mismatch");
      if(name==="supabase_db_"+project&&!bound.includes(" -> "+dbPort))throw Error("Local PG listener mismatch");
    }
    for(const suffix of ["db","kong"]){
      const label=await call("docker",["inspect","--format",'{{index .Config.Labels "com.supabase.cli.project"}}',"supabase_"+suffix+"_"+project]);
      if(label!==project)throw Error("Separate test stack label differs");
    }
    const psql=args=>call("psql",[localDb,"-XAt","-v","ON_ERROR_STOP=1",...args]);
    if(await psql(["-c","select current_setting('server_version_num')::int/10000"])!=="17")
      throw Error("Unexpected local PG version");
    const migrations=join(state.source,"supabase/migrations");
    const all=(await readdir(migrations)).filter(f=>/^[0-9]{14}_[a-zA-Z0-9_-]+[.]sql$/.test(f)).sort();
    if(all.length<100)throw Error("Incomplete reviewed migration source");
    for(const f of all){
      if(f.startsWith("202609")||f.startsWith("202610")){
        if(f==="20260912230000_test_platform_rls_auto_enable.sql"||f==="20261030095900_test_platform_client_acl_baseline.sql")
          throw Error("Unexpected root fixture conflict");
      }
    }
    // Apply the exact two test-only hosted-platform shims at the original
    // migration coordinate, not before/after an arbitrary fixture.
    const bootstrap=join(work,"20260912230000_test_platform_rls_auto_enable.sql");
    const acl=join(work,"20261030095900_test_platform_client_acl_baseline.sql");
    await writeFile(bootstrap,"create or replace function public.rls_auto_enable() returns event_trigger language plpgsql as $$begin null; end;$$;\n",{mode:0o600});
    await writeFile(acl,"revoke select on table public.sale_empty_decisions, public.shop_profile from anon;\ngrant select on table public.sale_empty_decisions, public.shop_profile to authenticated;\n",{mode:0o600});
    const injected=new Map([[bootstrap.split("/").at(-1),bootstrap],[acl.split("/").at(-1),acl]]);
    for(const f of [...all,...injected.keys()].sort()){
      const filename=injected.get(f)??join(migrations,f);
      if(f==="20261018124000_finalize_legacy_creation_api_cutover.sql"){
        await psql(["-f",join(state.source,"supabase/tests/legacy_creation_pre_cutover_compat.sql")]);
        await psql(["-c","update private.legacy_creation_cutover_gate set authorized=true,authorized_at=now() where singleton"]);
        await psql(["-c","BEGIN; SET LOCAL depotflow.legacy_creation_cutover_attempt='confirmed';","-f",filename]);
      }else await psql(["-f",filename]);
    }
    await psql(["-c","notify pgrst, 'reload schema'"]);
    return {stop:cleanup,status:()=>call(cli,args(["status","-o","env"]),{cwd:work})};
  }catch(error){await cleanup();throw error;}
}
