import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";

// Never imported by the app. Patch only the throwaway CI worktree used by
// the existing localhost GoTrue/PostgREST phone rehearsal.
export async function installPausedReturnUiOverlay(){
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,"I_VERIFY_SYNTHETIC_WRITES_ONLY");
  assert.equal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,"I_VERIFY_DISPOSABLE_LOOPBACK_ONLY");
  assert.equal(process.env.API_URL,"http://127.0.0.1:54321");
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL,"http://127.0.0.1:54321");
  assert.equal(process.env.DB_URL,"postgresql://postgres:postgres@127.0.0.1:54322/postgres");
  const route=new URL("../../../src/app/businesses/[businessId]/customers/[customerId]/returns/receive/",import.meta.url);
  const actionPath=new URL("actions.ts",route),formPath=new URL("return-form.tsx",route);
  const [action,form]=await Promise.all([readFile(actionPath,"utf8"),readFile(formPath,"utf8")]);
  const replace=(source,before,after)=>{
    assert.ok(source.includes(before)&&source.indexOf(before)===source.lastIndexOf(before),"Return fixture overlay anchor moved");
    return source.replace(before,()=>after);
  };
  const imported=replace(form,'import {saveCustomerActualReturn} from "./actions";',
    'import {saveCustomerActualReturn,checkHeldV2ReturnFixture} from "./actions";');
  const policy=replace(imported,
    "    const locks=navigator.locks;",
    `    const locks=navigator.locks;
    const checkingHeldV2=Boolean(retry && pending.version===2);
    if(checkingHeldV2 && !locks){
      setError("Could not confirm which return is pending. Check it again.");
      busy.current=false;setSending(false);return;
    }
    let checkedEpoch:string|null=null;`);
  const claim=replace(policy,
    "          window.localStorage.setItem(key,serialized);",
    `          if(checkingHeldV2){
            // The held entry is read in place: never normalize/rewrite its bytes.
            if(current!==serialized){
              setError("Could not confirm which return is pending. Check it again.");
              return;
            }
            checkedEpoch=window.localStorage.getItem(epochKey);
            claimed=true;
            return;
          }
          window.localStorage.setItem(key,serialized);`);
  const wired=replace(claim,
    "      const result=await saveCustomerActualReturn({actorId,businessId,customerId,...pending});",
    `      const result=await (checkingHeldV2?checkHeldV2ReturnFixture:saveCustomerActualReturn)({actorId,businessId,customerId,...pending});
      if(checkingHeldV2 && !result.ok){
        setError(result.message);
        return;
      }
      if(result.ok && checkingHeldV2){
        let accepted=false;
        const accept=()=>{
          const current=window.localStorage.getItem(key);
          if(current!==serialized || window.localStorage.getItem(epochKey)!==checkedEpoch){
            setRetry(current?JSON.parse(current):null);setReview(null);
            setError("This pending return changed while checking. Check it again.");
            return;
          }
          window.localStorage.removeItem(key);
          if(window.localStorage.getItem(key)!==null)throw new Error("Pending return cleanup could not be confirmed.");
          accepted=true;
        };
        try {
          if(!locks)throw new Error("Cannot check held return without its browser lock.");
          await withBoundedSaleDraftLock(locks,key,accept);
        } catch {
          setError("Could not confirm which return is pending. Check it again.");
          return;
        }
        if(accepted){setSaved({...pending,stockPosted:true});setRetry(null);}
        return;
      }`);
  const reader=`
export async function checkHeldV2ReturnFixture(input: Parameters<typeof saveCustomerActualReturn>[0]):
  Promise<{ok:true;stockPosted:boolean}|{ok:false;retry:true;message:string}> {
  const unresolved={ok:false,retry:true,message:"Return not confirmed yet. Keep checking this same return."} as const;
  const {actorId,businessId,customerId,requestId,date,plan,version,agreement,crateCredit}=input;
  if(version!==2 || agreement || !plan || ![actorId,businessId,customerId,requestId].every(isUuid)
    || !/^\\d{4}-\\d{2}-\\d{2}$/.test(date)
    || ![plan.complete,plan.bare,plan.loose,plan.credits].every(Array.isArray))return unresolved;
  const client=await createClient();
  const session=await client.auth.getUser();
  if(session.error||session.data.user?.id!==actorId)return unresolved;
  const call=client.rpc.bind(client) as unknown as (name:string,args:Record<string,unknown>)=>
    Promise<{data:unknown;error:unknown}>;
  // Scoped positive open evidence is required before calling the writer.
  // False is not a paused assertion; only the exact scoped reader can prove it.
  const capability=await call("can_record_customer_return_v2",{p_business_id:businessId});
  if(capability.error || typeof capability.data!=="boolean")return unresolved;
  if(capability.data===true){
    const saved=await saveCustomerActualReturn(input);
    // No outcome from a held writer check may discard the pending input.
    return saved.ok && saved.stockPosted ? saved : unresolved;
  }
  const result=await call("find_paused_customer_return_v2",{
    p_business_id:businessId,p_customer_id:customerId,p_request_id:requestId,p_business_date:date,
    p_complete:plan.complete,p_bare:plan.bare,p_loose:plan.loose,
    p_bottle_credits:plan.credits,p_crate_credit:crateCredit??null,
  });
  if(result.error||!result.data||typeof result.data!=="object")return unresolved;
  const dto=result.data as Record<string,unknown>;
  if(dto.requestId!==requestId||dto.stockPostingVersion!==2)return unresolved;
  if(crateCredit
    ? dto.crateCredit!==crateCredit.quantity||dto.crateRemaining!==crateCredit.expectedOwed-crateCredit.quantity
    : dto.crateCredit!==undefined||dto.crateRemaining!==undefined)return unresolved;
  return {ok:true,stockPosted:true};
}
`;
  const restore=()=>Promise.all([writeFile(actionPath,action),writeFile(formPath,form)]);
  try {await writeFile(actionPath,action+reader);await writeFile(formPath,wired);}
  catch(error){await restore();throw error;}
  return restore;
}
