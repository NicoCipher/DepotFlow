// A sealed, Unix-only Docker capability for the pinned disposable Supabase
// bootstrap. No TCP listener, upgrade/exec transport, Docker authentication
// forwarding, registry, image creation/build, or generic daemon pass-through.
import { chmod, lstat, realpath, rm } from "node:fs/promises";
import { createServer, request } from "node:http";
import { dirname, isAbsolute, resolve } from "node:path";

const registry="public.ecr.aws/supabase/";
const digest=/^sha256:[a-f0-9]{64}$/;
const id=/^[a-f0-9]{64}$/;
export const cachedProject="depotflow-private-android-setup";
export const cachedNetwork=cachedProject+"-network";
// v2.119.0's observed startup includes two prefetched dependencies even
// with -x. OCI manifest digests are not interchangeable with daemon IDs.
export const cachedImages=Object.freeze(Object.entries({
  "postgres:17.11.0.002":"0450166354dc9c1d25f0322ac8b580774d4fb0184d2b087f6e4fe9499c66cf53",
  "gotrue:v2.197.0":"1736a63078f5922b198c4cbe50f80ab9a2d3b54fe8b7b6cfb2e9dc5dbbc12c6b",
  "postgrest:v16.4":"d155c6718ed9a9f990d159a2ab7c0a3f16944dbb6d0a0344557421042acfe0df",
  "kong:2.8.1":"1b53405d8680a09d6f44494b7990bf7da2ea43f84a258c59717d4539abf09f6d",
  "realtime:v2.140.3":"f66c721c71b576f5854c78f86df0c78a98368d900dcf62e4ddd96c6913139999",
  "storage-api:v1.79.28":"1f6c99d3952d78d57129802aa2ae8a80d75e327492cf24742fd0aeaf90967b96",
}).map(([ref,tagDigest])=>Object.freeze({
  tag:registry+ref,ref:registry+ref.split(":")[0]+"@sha256:"+tagDigest,
})));

const dockerSocket="/var/run/docker.sock";
const ownedName=new RegExp("^supabase_[a-z0-9_-]+_"+cachedProject+"$");
const offeredPorts=new Set(["127.0.0.1:54321","127.0.0.1:54322"]);
const label="com.supabase.cli.project";
const netLabel="org.depotflow.scope";
const bound=Object.freeze({message:"Disposable Docker request refused"});
const noBody=new Set(["GET","HEAD","DELETE"]);

async function collect(stream,limit){
  const chunks=[];let size=0;
  for await(const chunk of stream){
    size+=chunk.length;
    if(size>limit)throw Error("bound");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function daemon(method,path,body){
  return new Promise((accept,reject)=>{
    const upstream=request({method,path,socketPath:dockerSocket,timeout:12_000,
      headers:body===undefined?{}:{"content-type":"application/json","content-length":body.length}},res=>{
      collect(res,4*1024*1024).then(data=>accept({status:res.statusCode,body:data,
        headers:{"content-type":res.headers["content-type"]??"application/json",
          ...(res.headers["api-version"]?{"api-version":res.headers["api-version"]}:{}),
          ...(method==="HEAD"&&path.includes("/archive?")&&
            /^[A-Za-z0-9+/=]{1,4096}$/.test(res.headers["x-docker-container-path-stat"]??"")?
            {"x-docker-container-path-stat":res.headers["x-docker-container-path-stat"]}:{})}}),reject);
    });
    upstream.on("error",reject);
    upstream.on("timeout",()=>upstream.destroy(Error("local engine timeout")));
    upstream.end(body);
  });
}

async function object(path){
  const r=await daemon("GET",path);
  if(r.status===404)return null;
  if(r.status!==200)throw Error("unverified daemon response");
  const result=JSON.parse(r.body);
  if(!result||typeof result!=="object"||Array.isArray(result))throw Error("unverified daemon record");
  return result;
}

export async function inspectExactCachedImages(){
  const verified=new Map(), ids=new Set();
  for(const pin of cachedImages){
    const info=await object("/images/"+pin.tag+"/json");
    if(!info||!digest.test(info.Id??"")||ids.has(info.Id)||info.Os!=="linux"||info.Architecture!=="amd64"||
      !info.RepoTags?.includes(pin.tag)||!info.RepoDigests?.includes(pin.ref))
      throw Error("Pinned disposable image cache failed closed");
    verified.set(pin.tag,info.Id);
    ids.add(info.Id);
  }
  return verified;
}

function candidateVolume(value){
  return typeof value==="string"&&ownedName.test(value);
}
function inside(work,value){
  return typeof value==="string"&&isAbsolute(value)&&resolve(value)===value&&value.startsWith(work+"/");
}
function mountAllowed(m,work){
  if(!m||typeof m.Target!=="string"||!m.Target.startsWith("/")||
    /^\/(?:var\/run|run|proc|sys|dev|tmp\/docker)(?:\/|$)/.test(m.Target)||m.Target.includes(".."))
    return false;
  if(m.Type==="volume")return candidateVolume(m.Source)&&!m.VolumeOptions?.DriverConfig;
  if(m.Type==="bind")return m.ReadOnly===true&&inside(work,m.Source)&&
    (!m.BindOptions?.Propagation||m.BindOptions.Propagation==="rprivate");
  return false;
}
function checkBind(value,work){
  if(typeof value!=="string")return false;
  const [src,dst,mode,extra]=value.split(":");
  if(extra!==undefined||!dst?.startsWith("/")||/^\/(?:var\/run|run|proc|sys|dev)(?:\/|$)/.test(dst)||dst.includes(".."))return false;
  return candidateVolume(src)?mode===undefined||["ro","rw"].includes(mode):inside(work,src)&&mode==="ro";
}
async function verifiedCreate(value,work,network,images,note){
  const refuse=name=>{note(name);return null;};
  if(!value||value.Labels?.[label]!==cachedProject||
    typeof value.Image!=="string"||!images.has(value.Image)||
    value.Tty===true||value.OpenStdin===true)return refuse("create_scope");
  const cfg=value.HostConfig;
  if(!cfg||cfg.NetworkMode!==cachedNetwork)return refuse("create_network");
  if(cfg.Privileged||cfg.PublishAllPorts||cfg.CapAdd?.length||
    cfg.Devices?.length||cfg.DeviceRequests?.length||cfg.DeviceCgroupRules?.length||
    (cfg.SecurityOpt??[]).some(x=>!/^no-new-privileges(?:[:=]true)?$/.test(x))||
    cfg.PidMode||cfg.IpcMode||cfg.UTSMode||cfg.UsernsMode||cfg.CgroupParent||cfg.CgroupnsMode==="host"||cfg.Links?.length||
    cfg.VolumesFrom?.length||cfg.Runtime&&cfg.Runtime!=="runc")return refuse("create_privilege");
  if(!Array.isArray(cfg.Binds??[])||!(cfg.Binds??[]).every(x=>checkBind(x,work))||
    !Array.isArray(cfg.Mounts??[])||!(cfg.Mounts??[]).every(m=>mountAllowed(m,work)))return refuse("create_mount");
  const bindSources=[...(cfg.Mounts??[]).filter(m=>m.Type==="bind").map(m=>m.Source),
    ...(cfg.Binds??[]).map(x=>x.split(":")[0]).filter(x=>x.startsWith("/"))];
  for(const source of bindSources){
    const actual=await realpath(source).catch(()=>null);
    if(actual!==source||!inside(work,actual))return refuse("create_bind_source");
    const entry=await lstat(actual);
    if(!entry.isFile()&&!entry.isDirectory())return refuse("create_bind_source");
  }
  const endpoints=value.NetworkingConfig?.EndpointsConfig??{};
  if(Object.keys(endpoints).some(net=>net!==cachedNetwork)||
    Object.values(endpoints).some(x=>x?.NetworkID&&x.NetworkID!==network))return refuse("create_network_endpoint");
  const ports={};
  for(const [port,entries] of Object.entries(cfg.PortBindings??{})){
    if(!/^\d{1,5}\/tcp$/.test(port)||!Array.isArray(entries)||
      entries.some(x=>!["","127.0.0.1"].includes(x?.HostIp??"")||!offeredPorts.has("127.0.0.1:"+x?.HostPort)))return refuse("create_ports");
    ports[port]=entries.map(x=>({HostIp:"127.0.0.1",HostPort:x.HostPort}));
  }
  // Never ask the daemon to resolve a registry tag at container creation.
  // Its already-vetted immutable local image ID is the only image input.
  return {...value,Image:images.get(value.Image),HostConfig:{...cfg,PortBindings:ports,
    LogConfig:{Type:"json-file",Config:{"max-size":"1m","max-file":"1"}}}};
}

function safePath(raw){
  if(typeof raw!=="string"||!raw.startsWith("/")||raw.startsWith("//")||raw.length>2500||raw.includes("#"))return null;
  const [pathname,search="",...extra]=raw.split("?");
  if(extra.length||/[\r\n\\]/.test(pathname)||/%(?:2e|5c|00)/i.test(pathname)||
    pathname.split("/").some(x=>x==="."||x===".."))return null;
  const api=pathname.match(/^\/v1[.]\d{2}(?=\/)/)?.[0]??"";
  return {api,path:pathname.slice(api.length),query:new URLSearchParams(search)};
}
const stripped=v=>v?.replace(/^\//,"");
const listFilter=()=>"?filters="+encodeURIComponent(JSON.stringify({label:{[label+"="+cachedProject]:true}}));
function reply(res,status,body=bound,headers={"content-type":"application/json"}){
  if(!res.destroyed){res.writeHead(status,headers);res.end(Buffer.isBuffer(body)?body:JSON.stringify(body));}
}

export async function startCachedSupabaseEngine({socket,work,admitted}){
  const parent=dirname(socket);
  if(!isAbsolute(socket)||!inside(parent,work)||typeof admitted!=="function"||!admitted())throw Error("No local cache authority");
  const fs=await lstat(parent), engine=await lstat(dockerSocket);
  if(!fs.isDirectory()||fs.uid!==process.getuid()||(fs.mode&0o077)!==0||
    !engine.isSocket()||engine.uid!==0||(engine.mode&0o002)!==0)throw Error("No private cached-engine socket");
  const images=await inspectExactCachedImages();
  const chosen=await object("/networks/"+cachedNetwork);
  if(!chosen||!id.test(chosen.Id??"")||chosen.Name!==cachedNetwork||
    chosen.Labels?.[netLabel]!=="private-phone-one-device"||
    chosen.Options?.["com.docker.network.bridge.host_binding_ipv4"]!=="127.0.0.1")throw Error("Unverified stack bridge");
  let gone=false,closing;
  const refused=new Map(), observed=new Map();
  const note=name=>refused.set(name,(refused.get(name)??0)+1);
  const see=name=>observed.set(name,(observed.get(name)??0)+1);
  async function ownsContainer(api,ref){
    if(!ownedName.test(ref)&&!id.test(ref))return null;
    const record=await object(api+"/containers/"+ref+"/json");
    if(!record)see(ownedName.test(ref)?"owned_not_started":"unknown_container");
    if(!record)return ownedName.test(ref)?{absent:ref}:null;
    return ownedName.test(stripped(record.Name)??"")&&record.Config?.Labels?.[label]===cachedProject&&
      id.test(record.Id??"")?record.Id:null;
  }
  async function allow(req){
    const parsed=safePath(req.url), method=req.method;
    if(!parsed||!["GET","HEAD","POST","DELETE"].includes(method)||gone||!admitted())return null;
    const {api,path,query}=parsed;
    see(path==="/_ping"?"ping":path.startsWith("/images/")?"image":path.startsWith("/networks/")?"network":
      path.startsWith("/containers/")?"container":path.startsWith("/volumes")?"volume":"other");
    if(noBody.has(method)&&(req.headers["transfer-encoding"]||
      req.headers["content-length"]&&req.headers["content-length"]!=="0"))return null;
    const call=(name=path,body)=>({path:api+name,body});
    if((method==="GET"||method==="HEAD")&&path==="/_ping")return call();
    if(method==="GET"&&["/version","/info"].includes(path))return call();
    if(method==="GET"&&path==="/images/json")return call(path+"?filters="+encodeURIComponent(JSON.stringify({reference:[...images.keys()]})));
    if(method==="GET"&&path.startsWith("/images/")&&path.endsWith("/json")){
      let tag;try{tag=decodeURIComponent(path.slice(8,-5));}catch{return null;}
      if(images.has(tag))return call("/images/"+images.get(tag)+"/json");
      return null;
    }
    if(method==="GET"&&(path==="/networks/"+cachedNetwork||path==="/networks/"+chosen.Id))return call("/networks/"+chosen.Id);
    if(method==="POST"&&path==="/networks/create"){
      const sent=JSON.parse(await collect(req,4096));
      if(sent?.Name===cachedNetwork&&sent.Labels?.[label]===cachedProject)
        return {status:409}; // the exact precreated private network already exists
      return null;
    }
    if(method==="GET"&&path==="/containers/json")return call(path+listFilter()+"&all=1");
    if(method==="POST"&&path==="/containers/prune"){
      const requested=query.get("filters");
      const owned=label+"="+cachedProject;
      try{
        const filters=JSON.parse(requested), values=filters?.label;
        if(Object.keys(filters).length===1&&((Array.isArray(values)&&values.length===1&&values[0]===owned)||
          (!Array.isArray(values)&&Object.keys(values).length===1&&values[owned]===true)))
          return {status:200,body:{ContainersDeleted:[],SpaceReclaimed:0}};
      }catch{}
      return null;
    }
    if(method==="GET"&&path==="/volumes")return call(path+listFilter());
    if(method==="POST"&&path==="/containers/create"){
      const declared=query.get("name");
      if([...query.keys()].some(k=>k!=="name"&&k!=="platform")||query.getAll("name").length>1||
        query.getAll("platform").length>1||(query.has("platform")&&query.get("platform")!=="linux/amd64")){
        note("create_query");return null;
      }
      const buffer=await collect(req,256*1024);
      const body=JSON.parse(buffer);
      const name=declared||(body?.Image===cachedImages[0].tag?"supabase_db_probe_"+cachedProject:null);
      if(!ownedName.test(name??"")){note("create_name");return null;}
      const vetted=await verifiedCreate(body,work,chosen.Id,images,note);
      if(!vetted){note("container_parameters");return null;}
      return call(path+"?name="+name+(query.has("platform")?"&platform=linux%2Famd64":""),Buffer.from(JSON.stringify(vetted)));
    }
    if(method==="POST"&&path==="/volumes/create"){
      const body=JSON.parse(await collect(req,4096));
      if(!candidateVolume(body?.Name)||body.Labels?.[label]!==cachedProject||
        body.Driver&&body.Driver!=="local"||Object.keys(body.DriverOpts??{}).length)return null;
      return call(path,Buffer.from(JSON.stringify(body)));
    }
    if(method==="GET"||method==="DELETE"){
      const exec=path.match(/^\/volumes\/([A-Za-z0-9_-]+)$/);
      if(exec&&candidateVolume(exec[1])){
        const volume=await object(api+path);
        if(!volume)return {status:404};
        if(volume.Labels?.[label]===cachedProject)return call();
        return null;
      }
    }
    const match=path.match(/^\/containers\/([A-Za-z0-9_-]+)(\/[a-z]+)?$/);
    if(match){
      const [,ref,endpoint=""]=match;
      const permitted=method==="GET"&&["/json","/logs"].includes(endpoint)||
        method==="HEAD"&&endpoint==="/archive"||
        method==="POST"&&["/start","/stop","/kill"].includes(endpoint)||
        method==="DELETE"&&endpoint==="";
      if(!permitted)return null;
      const scoped=await ownsContainer(api,ref);
      if(!scoped)return {status:404};
      if(scoped.absent)return {status:404,message:"No such container: "+scoped.absent};
      if(method==="HEAD"&&endpoint==="/archive"){
        const probe=query.get("path")??"";
        if(query.size!==1||!/^\/(?:[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)?\/?$/.test(probe)||
          probe.length>250||resolve(probe)!==probe.replace(/\/$/,"")&&probe!=="/"||
          /^\/(?:run|var\/run|proc|sys|dev)(?:\/|$)/.test(probe)){
          note("archive_stat_path");return null;
        }
        // Only metadata on this already authenticated disposable container;
        // no archive content, exec or writes are available through this path.
        return call("/containers/"+scoped+"/archive?path="+encodeURIComponent(probe));
      }
      const suffix=endpoint==="/logs"?"?stdout=1&stderr=1&tail=50":
        endpoint==="/stop"?"?t=8":method==="DELETE"?"?force=1&v=1":"";
      return call("/containers/"+scoped+endpoint+suffix);
    }
    // No handler for image create/push/import/load, build, plugin, swarm,
    // container exec/attach, unknown resources, or any upgrade transport.
    return null;
  }
  const server=createServer({maxHeaderSize:8192},async(req,res)=>{
    const routePath=safePath(req.url)?.path??"";
    const method=["GET","POST","PUT","DELETE","HEAD"].includes(req.method)?req.method:"other";
    const ctrl=routePath==="/containers/create"?"create":
      routePath==="/containers/json"?"list":
      routePath.endsWith("/archive")?"archive":
      routePath.endsWith("/start")?"start":
      routePath.endsWith("/attach")?"attach":
      routePath.endsWith("/wait")?"wait":
      routePath.endsWith("/json")?"inspect":
      routePath.endsWith("/exec")?"exec":
      routePath.endsWith("/logs")?"logs":"other";
    if(routePath.startsWith("/containers/"))see("container_"+method+"_"+ctrl);
    try{
      const route=await allow(req);
      if(!route||gone||!admitted()){
        if(req.url?.includes("/images/create"))note("registry_pull_denied");
        else if(req.url?.includes("/build"))note("image_build_denied");
        else if(req.url?.includes("/containers/"))note("container_denied_"+method+"_"+ctrl);
        else if(req.url?.includes("/networks/"))note("network_denied");
        else if(req.url?.includes("/volumes/"))note("volume_denied");
        else note("daemon_route_denied");
        return reply(res,403);
      }
      if(route.status)return reply(res,route.status,route.body??(route.message?{message:route.message}:
        route.status===409?{message:"Exact local network already exists"}:bound));
      const result=await daemon(req.method,route.path,route.body);
      if(result.status>=400)see(result.status===404?"daemon_not_found":"daemon_refusal");
      if(gone||!admitted())return reply(res,403);
      reply(res,result.status,result.body,result.headers);
    }catch{note("daemon_request_invalid");return reply(res,403);}
  });
  server.requestTimeout=10_000;server.headersTimeout=4000;
  server.on("upgrade",(_req,conn)=>conn.destroy());
  server.on("connect",(_req,conn)=>conn.destroy());
  await new Promise((ok,no)=>{server.once("error",no);server.listen(socket,ok);});
  await chmod(socket,0o600).catch(async()=>{server.close();await rm(socket,{force:true});throw Error("Could not make engine socket private");});
  return {host:"unix://"+socket,refusals:()=>Object.fromEntries(refused),activity:()=>Object.fromEntries(observed),close(){
    if(closing)return closing;
    gone=true;
    closing=new Promise(ok=>{server.close(ok);server.closeAllConnections();}).then(()=>rm(socket,{force:true}));
    return closing;
  }};
}
