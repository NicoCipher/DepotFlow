// Disposable signed fixture only. No production route references this module.
export const fixtureDepot="89c00000-0000-4000-9000-000000000021";
export const fixtureCrate="89c00000-0000-4000-9000-000000000031";
export function rehearsalEnabled(){
  return process.env.GITHUB_ACTIONS==="true"&&
    process.env.DEPOTFLOW_SIGNED_COUNT_E2E==="I_VERIFY_DISPOSABLE_COUNT_ONLY"&&
    process.env.NEXT_PUBLIC_SUPABASE_URL==="http://127.0.0.1:54321";
}
