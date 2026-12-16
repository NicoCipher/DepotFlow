import { isUuid } from "./ids.ts";
import type { SaleCatalog } from "./sale-builder.ts";
import type { CheckoutDepositRates } from "./checkout-deposit.ts";

export type DepotReviewScope = { businessId: string; sessionOwnerId: string };
type Catalogue = {catalog:SaleCatalog; depositRates:CheckoutDepositRates|null};
export type RecordedBalance =
  | { state:"recorded"; amount:number }
  // The current SQL reader returns zero both for a real zero and for no
  // opening entry. Do not call that result a verified opening balance.
  | { state:"zero_or_unrecorded" };
type Success = Catalogue & DepotReviewScope & {customerId:string|null;previousBalance:RecordedBalance|null};
type FailureCode = "session_expired"|"access_denied"|"customer_invalid"|"debt_unavailable"|"network_error";
type Outcome = {status:200;data:Success} | {status:400|401|403|503;data:{error:string;code:FailureCode}};
type Membership = {business_id:string;member_kind:string;business_status:string};
type Dependencies = {
  memberships():Promise<Membership[]|null>;
  readiness(businessId:string):Promise<boolean>;
  catalogue(businessId:string):Promise<Catalogue|null>;
  balance(businessId:string,customerId:string):Promise<number|null>;
};
type ReviewFailure = Extract<Outcome, { status: 400 | 401 | 403 | 503 }>;
const failure=(status:400|401|403|503,code:FailureCode,error:string):ReviewFailure=>({status,data:{code,error}});

async function checkReviewAccess(userId:string|null, scope:DepotReviewScope, customerId:string|null,
  deps:Pick<Dependencies,"memberships" | "readiness">):Promise<ReviewFailure|null> {
  if(!userId) return failure(401,"session_expired","Sign in again to review the sale.");
  if(!isUuid(scope.businessId)||!isUuid(scope.sessionOwnerId)||userId!==scope.sessionOwnerId)
    return failure(403,"access_denied","The selected depot or signed-in account has changed.");
  if(customerId!==null&&!isUuid(customerId)) return failure(400,"customer_invalid","Choose a current customer.");
  const memberships=await deps.memberships();
  if(!memberships) return failure(503,"network_error","Could not check depot access. Try again.");
  if(!memberships.some(row=>row.business_id===scope.businessId&&row.member_kind==="owner"&&row.business_status==="active"))
    return failure(403,"access_denied","This depot is not available to this account.");
  if(!await deps.readiness(scope.businessId))
    return failure(503,"network_error","Sale review is unavailable while depot checkout is paused.");
  return null;
}

type BalancePreview=DepotReviewScope&{customerId:string;amount:number};
function validAmount(amount:unknown):amount is number {
  return typeof amount==="number"&&Number.isSafeInteger(amount)&&amount>=0&&amount<=2147483647;
}

/** The balance RPC independently verifies the payment capability and rejects
 * archived customers and customers outside the depot. No catalogue payload. */
export async function previewSharedDepotBalance(userId:string|null,scope:DepotReviewScope,customerId:string,
  deps:Pick<Dependencies,"memberships" | "readiness" | "balance">):Promise<{status:200;data:BalancePreview}|ReviewFailure> {
  try {
    const denied=await checkReviewAccess(userId,scope,customerId,deps);
    if(denied) return denied;
    const amount=await deps.balance(scope.businessId,customerId);
    if(!validAmount(amount)) return failure(503,"debt_unavailable","Could not check the recorded previous balance.");
    return {status:200,data:{...scope,customerId,amount}};
  } catch {
    return failure(503,"network_error","Could not check this customer’s previous balance. Try again.");
  }
}

/** Coordinate only authorized, scoped reads. The backend data readers still
 * enforce their own authenticated access rules. Never close a sale here. */
export async function reviewSharedDepotCheckout(userId:string|null, scope:DepotReviewScope, customerId:string|null, deps:Dependencies):Promise<Outcome> {
  try {
    const denied=await checkReviewAccess(userId,scope,customerId,deps);
    if(denied) return denied;
    const snapshot=await deps.catalogue(scope.businessId);
    if(!snapshot) return failure(503,"network_error","Could not check prices and stock. Try again.");
    let previousBalance:RecordedBalance|null = null;
    if(customerId!==null) {
      if(!snapshot.catalog.customers.some(row=>row.id===customerId))
        return failure(400,"customer_invalid","This customer is no longer available in the selected depot.");
      const amount=await deps.balance(scope.businessId,customerId);
      if(!validAmount(amount))
        return failure(503,"debt_unavailable","Could not check the recorded previous balance.");
      previousBalance=amount===0?{state:"zero_or_unrecorded"}:{state:"recorded",amount};
    }
    return {status:200,data:{...snapshot,...scope,customerId,previousBalance}};
  } catch {
    return failure(503,"network_error","Could not review this depot sale. Try again.");
  }
}

/** Read a current depot snapshot independently of the write queue.
 * Scope is checked both at the server and when accepting the result. */
export async function requestSharedDepotReview(
  scope:DepotReviewScope,customerId:string|null,signal?:AbortSignal,fetcher:typeof fetch=fetch,
):Promise<Success> {
  if(!isUuid(scope.businessId)||!isUuid(scope.sessionOwnerId)||(customerId!==null&&!isUuid(customerId)))
    throw new Error("Choose the depot and customer again.");
  const response=await fetcher(`/api/businesses/${scope.businessId}/checkout/review`,{
    method:"POST",credentials:"same-origin",cache:"no-store",signal,
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({sessionOwnerId:scope.sessionOwnerId,customerId}),
  });
  const value:unknown=await response.json();
  if(!value||typeof value!=="object"||Array.isArray(value))
    throw new Error("Could not verify checkout review.");
  const row=value as Partial<Success>&{error?:unknown};
  if(!response.ok) throw new Error(typeof row.error==="string"?row.error:"Could not review this depot sale.");
  const balance=row.previousBalance;
  const balanceValid=customerId===null?balance===null:balance?.state==="zero_or_unrecorded"||
    (balance?.state==="recorded"&&Number.isSafeInteger(balance.amount)&&balance.amount>0&&balance.amount<=2147483647);
  if(row.businessId!==scope.businessId||row.sessionOwnerId!==scope.sessionOwnerId||row.customerId!==customerId||
    !row.catalog||!Array.isArray(row.catalog.products)||!Array.isArray(row.catalog.customers)||
    (customerId!==null&&!row.catalog.customers.some(c=>c?.id===customerId))||!balanceValid||
    !Array.isArray(row.catalog.crateTypes)||!Array.isArray(row.catalog.swapRules)||
    !(row.depositRates===null||(typeof row.depositRates==="object"&&row.depositRates.terms&&
      Array.isArray(row.depositRates.terms.crates)&&Number.isSafeInteger(row.depositRates.revision))))
    throw new Error("This review does not match the selected depot or customer. Try again.");
  return row as Success;
}


export async function requestSharedDepotBalance(
  scope:DepotReviewScope,customerId:string,signal?:AbortSignal,fetcher:typeof fetch=fetch,
):Promise<Response> {
  if(!isUuid(scope.businessId)||!isUuid(scope.sessionOwnerId)||!isUuid(customerId))
    throw new Error("Choose the depot and customer again.");
  const response=await fetcher(`/api/businesses/${scope.businessId}/checkout/review`,{
    method:"POST",credentials:"same-origin",cache:"no-store",signal,
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({sessionOwnerId:scope.sessionOwnerId,customerId,mode:"balance"}),
  });
  if(!response.ok) return response;
  const value:unknown=await response.json();
  if(!value||typeof value!=="object"||Array.isArray(value))
    throw new Error("Could not verify the previous balance.");
  const row=value as Partial<BalancePreview>;
  if(row.businessId!==scope.businessId||row.sessionOwnerId!==scope.sessionOwnerId||row.customerId!==customerId||!validAmount(row.amount))
    throw new Error("This balance does not match the selected depot or customer.");
  return Response.json({amount:row.amount});
}
