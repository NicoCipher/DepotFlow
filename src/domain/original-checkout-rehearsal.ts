/** A test path on the existing sale route. An ordinary query or flag
 * cannot make the shared UI appear against a hosted Supabase project. */
export function canRehearseOriginalCheckout(
  selection:unknown,disposableFlag:unknown,supabaseUrl:unknown,
) {
  return selection==="1"&&disposableFlag==="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY"&&
    supabaseUrl==="http://127.0.0.1:54321";
}

/** A distinct disposable CI switch; a URL parameter or a hosted config
 * cannot enable the rehearsal writer. Enforced again by the server action. */
export function canWriteOriginalCheckoutRehearsal(disposableFlag:unknown,supabaseUrl:unknown,ci:unknown,writeFlag:unknown,businessId:unknown) {
  return canRehearseOriginalCheckout("1",disposableFlag,supabaseUrl) &&
    ci==="true" && writeFlag==="I_VERIFY_SYNTHETIC_WRITES_ONLY" &&
    businessId==="a7300000-0000-4000-9000-000000000001";
}

/** A second opt-in only for the signed mixed-sale fixture. Never enabled by
 * URL input, normal CI, or any hosted database. */
export function canWriteMixedOriginalCheckoutRehearsal(
  selection:unknown, disposableFlag:unknown, supabaseUrl:unknown,
  ci:unknown, writeFlag:unknown, businessId:unknown,
) {
  return selection==="I_VERIFY_MIXED_SYNTHETIC_WRITES_ONLY" &&
    canWriteOriginalCheckoutRehearsal(disposableFlag,supabaseUrl,ci,writeFlag,businessId);
}
