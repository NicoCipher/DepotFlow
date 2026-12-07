import "server-only";
import {canWriteOriginalCheckoutRehearsal} from "@/domain/original-checkout-rehearsal";
import {isUuid} from "@/domain/ids";
import type {createClient} from "@/lib/supabase/server";
import type {CompleteReturnChoice} from "@/components/complete-return-control";

export async function rehearsalCompleteReturnOptions(
  client:Awaited<ReturnType<typeof createClient>>,businessId:string,productIds:string[],
):Promise<CompleteReturnChoice[]> {
  if(process.env.DEPOTFLOW_COMPLETE_RETURN_E2E!=="I_VERIFY_SYNTHETIC_COMBINED_ONLY") return [];
  if(!canWriteOriginalCheckoutRehearsal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
    process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.GITHUB_ACTIONS,process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,businessId,process.env)) return [];
  const requested=new Set(productIds);
  if(!requested.size) return [];
  const {data,error}=await client.rpc("owner_checkout_complete_return_options",{p_business_id:businessId,p_owed_products:[...requested]});
  if(error||!data||typeof data!=="object"||Array.isArray(data)||data.businessId!==businessId||
    !Array.isArray(data.options)||data.options.length>100) throw new Error("Could not verify return choices for this depot.");
  const result:CompleteReturnChoice[]=[];
  const ids=new Set<string>();
  for(const option of data.options){
    if(!option||typeof option!=="object"||Array.isArray(option)) throw new Error("Cannot verify this return choice.");
    const {version,owedProductId,offeredCatalogueId,crateTypeId,incomingPockets,outgoingPockets,
      compatibleBottleIds,incomingStockKeys,offeredLabel,owedLabel}=option;
    if(typeof version!=="number"||!Number.isSafeInteger(version)||version<1||version!==data.version||
      typeof owedProductId!=="string"||!isUuid(owedProductId)||!requested.has(owedProductId)||
      typeof offeredCatalogueId!=="string"||!isUuid(offeredCatalogueId)||typeof crateTypeId!=="string"||!isUuid(crateTypeId)||
      typeof incomingPockets!=="number"||!Number.isSafeInteger(incomingPockets)||incomingPockets<1||incomingPockets>120||
      typeof outgoingPockets!=="number"||!Number.isSafeInteger(outgoingPockets)||outgoingPockets<1||outgoingPockets>120||incomingPockets===outgoingPockets||
      !Array.isArray(compatibleBottleIds)||compatibleBottleIds.length!==1||compatibleBottleIds[0]!==offeredCatalogueId||
      !Array.isArray(incomingStockKeys)||incomingStockKeys.length!==1||typeof incomingStockKeys[0]!=="string"||!incomingStockKeys[0].trim()||
      typeof offeredLabel!=="string"||!offeredLabel.trim()||typeof owedLabel!=="string"||!owedLabel.trim()){
      throw new Error("Cannot verify this return choice.");
    }
    const key=[owedProductId,offeredCatalogueId,crateTypeId].join(":");
    if(ids.has(key)) throw new Error("Cannot verify an ambiguous return choice.");
    ids.add(key);
    result.push({version,owedProductId,offeredCatalogueId,crateTypeId,incomingPockets,outgoingPockets,
      compatibleBottleIds:[offeredCatalogueId],incomingStockKeys:[incomingStockKeys[0]],offeredLabel,owedLabel});
  }
  return result;
}
