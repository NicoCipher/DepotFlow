import { isUuid } from "../../src/domain/ids.ts";

type CatalogueRow={business_id:string|null;id:string;name:string;pocket_count:number|null;is_legacy:boolean};
type StockRow={business_id:string|null;crate_type_id:string;quantity:number};
export type ExactCountChoice={crateTypeId:string;name:string;pockets:number|null;quantity:number|null};

/**
 * This reader joins only the exact branded crate identities and the ordinary
 * physical empty-crate balances. A missing stored row is distinct from a
 * recorded zero. An incomplete/failed read, duplicate row or unknown type
 * does not become a zero or permission to count.
 */
export function exactCountChoices(businessId:string,catalogue:CatalogueRow[]|null,stock:StockRow[]|null):ExactCountChoice[]|null{
  if(!isUuid(businessId)||!catalogue||!stock||catalogue.length>=250||stock.length>=250)return null;
  const depot=businessId.toLowerCase(),types=new Map<string,CatalogueRow>(),counts=new Map<string,number>();
  for(const row of catalogue){
    const id=typeof row.id==="string"?row.id.toLowerCase():"";
    if(row.business_id?.toLowerCase()!==depot||!isUuid(id)||row.is_legacy!==false||typeof row.name!=="string"||!row.name.trim()||
      (row.pocket_count!==null&&(!Number.isSafeInteger(row.pocket_count)||row.pocket_count<=0))||types.has(id)) return null;
    types.set(id,row);
  }
  for(const row of stock){
    const id=typeof row.crate_type_id==="string"?row.crate_type_id.toLowerCase():"";
    if(row.business_id?.toLowerCase()!==depot||!types.has(id)||counts.has(id)||
      !Number.isSafeInteger(row.quantity)||row.quantity<0||row.quantity>2147483647)return null;
    counts.set(id,row.quantity);
  }
  return [...types].map(([id,row])=>({
    crateTypeId:id,name:row.name.trim(),pockets:row.pocket_count,quantity:counts.get(id)??null,
  })).sort((a,b)=>a.name.localeCompare(b.name)||a.crateTypeId.localeCompare(b.crateTypeId));
}
