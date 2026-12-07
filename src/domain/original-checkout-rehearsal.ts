/** A test path on the existing sale route. An ordinary query or flag
 * cannot make the shared UI appear against a hosted Supabase project. */
export function canRehearseOriginalCheckout(
  selection:unknown,disposableFlag:unknown,supabaseUrl:unknown,
) {
  return selection==="1"&&disposableFlag==="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY"&&
    supabaseUrl==="http://127.0.0.1:54321";
}

type PrivatePhoneEnvironment = Record<string,string|undefined>;
/** A privately forwarded Codespace can exercise only its own synthetic,
 * local Supabase service. The startup script verifies private visibility
 * separately. The deadline is enforced again on every write and recovery. */
export function canUsePrivatePhoneRehearsal(env:PrivatePhoneEnvironment,now=Date.now()) {
  const name=env.CODESPACE_NAME;
  const deadline=Number(env.DEPOTFLOW_PRIVATE_PHONE_DEADLINE_MS);
  return env.CODESPACES==="true"&&env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN==="app.github.dev"&&
    typeof name==="string"&&/^[a-z0-9-]+$/.test(name)&&
    env.NEXT_PUBLIC_SITE_URL==="https://"+name+"-3167.app.github.dev"&&
    env.DEPOTFLOW_PRIVATE_PHONE_REHEARSAL==="I_VERIFY_PRIVATE_SYNTHETIC_PHONE_ONLY"&&
    Number.isSafeInteger(deadline)&&deadline>now&&deadline-now<=35*60*1000;
}

/** A distinct disposable CI or time-limited private rehearsal switch; a URL parameter or a hosted config
 * cannot enable the rehearsal writer. Enforced again by the server action. */
export function canWriteOriginalCheckoutRehearsal(disposableFlag:unknown,supabaseUrl:unknown,ci:unknown,writeFlag:unknown,businessId:unknown,phoneEnvironment?:PrivatePhoneEnvironment) {
  return canRehearseOriginalCheckout("1",disposableFlag,supabaseUrl) &&
    (ci==="true" || (phoneEnvironment!==undefined&&canUsePrivatePhoneRehearsal(phoneEnvironment))) && writeFlag==="I_VERIFY_SYNTHETIC_WRITES_ONLY" &&
    businessId==="a7300000-0000-4000-9000-000000000001";
}
