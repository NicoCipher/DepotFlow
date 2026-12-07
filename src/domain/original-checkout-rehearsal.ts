/** A test path on the existing sale route. An ordinary query or flag
 * cannot make the shared UI appear against a hosted Supabase project. */
export function canRehearseOriginalCheckout(
  selection:unknown,disposableFlag:unknown,supabaseUrl:unknown,
) {
  return selection==="1"&&disposableFlag==="I_VERIFY_DISPOSABLE_LOOPBACK_ONLY"&&
    supabaseUrl==="http://127.0.0.1:54321";
}
