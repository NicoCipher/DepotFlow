// Wire the same Supabase SSR library used by DepotFlow on the staging server.
// Use only trusted local CLI publishable key output; never read production env.
const api = "http://127.0.0.1:54321";
const cookieName = /^__Host-df-preview-[a-f0-9]{20}$/;
const clientKey = /^sb_publishable_[A-Za-z0-9_-]{10,150}$/;
const sbRoutes = new Set([
  "GET /auth/v1/user",
  "POST /auth/v1/token?grant_type=password",
  "POST /auth/v1/token?grant_type=refresh_token",
  "POST /rest/v1/rpc/list_my_businesses_for_setup",
]);

export function localAuthorityRequest(input, init) {
  const url = new URL(input instanceof Request ? input.url : input);
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  if (url.origin !== api || url.username || url.password || url.hash ||
      !sbRoutes.has(method+" "+url.pathname+url.search)) throw Error("Outside the setup-only authority scope");
}

const scopedName = (name,pin) => name === pin || name.startsWith(pin+".") && /^[0-9]{1,2}$/.test(name.slice(pin.length+1));

export function createRehearsalSessionFactory({
  sdk, publishableKey, cookiePrefix, request = globalThis.fetch, cookieLifetime = 180,
}) {
  if (!clientKey.test(publishableKey ?? "") || !cookieName.test(cookiePrefix ?? "") ||
      !Number.isInteger(cookieLifetime) || cookieLifetime < 1 || cookieLifetime > 180) {
    throw Error("Missing isolated rehearsal SDK settings");
  }
  return (req) => {
    let pending = [];
    const current = new Map();
    if (typeof req.cookie === "string" && req.cookie.length <= 24576) {
      for (const pair of sdk.parseCookieHeader(req.cookie)) {
        if (!scopedName(pair.name,cookiePrefix)) continue;
        if (current.has(pair.name)) throw Error("Duplicate rehearsal session cookie");
        current.set(pair.name,pair.value);
      }
    }
    const client = sdk.createServerClient(api,publishableKey,{
      cookieOptions:{ name:cookiePrefix, path:"/", sameSite:"strict",secure:true,httpOnly:true,maxAge:cookieLifetime },
      global:{fetch: async (input,init) => {
        localAuthorityRequest(input,init);
        return request(input,{...init,redirect:"error",signal:AbortSignal.timeout(4000)});
      }},
      cookies:{
        getAll:()=>[...current].map(([name,value])=>({name,value})),
        setAll:(values)=>{
          if (!Array.isArray(values) || pending.length+values.length>24) throw Error("Unexpected rehearsal cookie set");
          for (const {name,value,options} of values) {
            if (!scopedName(name,cookiePrefix)) throw Error("Unexpected rehearsal cookie");
            const removing = options?.maxAge===0 || !value;
            if (removing) current.delete(name);
            else current.set(name,value);
            pending.push(sdk.serializeCookieHeader(name,value,{
              path:"/",secure:true,httpOnly:true,sameSite:"strict",maxAge:removing?0:cookieLifetime,
            }));
          }
        },
      },
    });
    return {client,commitCookies:()=>{const out=pending;pending=[];return out;}};
  };
}
