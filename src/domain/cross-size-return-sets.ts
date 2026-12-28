import { isUuid } from "./ids.ts";

type Packaging = {crateTypeId:string; pockets:number;};
type IncomingPackaging = Packaging & {
  catalogueId:string;
  /** Bottle identities verified to physically fit this exact returned crate. */
  bottleTypes:readonly string[];
};
type OwedPackaging = Packaging & {productId:string};
type Direction = {returnedCatalogueId:string;owedProductId:string};
type Policy = {
  businessId:string; revision:number;
  incomingPackaging:readonly IncomingPackaging[];
  owedPackaging:readonly OwedPackaging[];
  /** Explicit directional permissions, resolved from the versioned catalogue.
   * Do not derive permissions from brewery, pocket count or a bare-crate swap. */
  completeExchanges:readonly Direction[];
};
type Owed = {productId:string; crates:number; bottles:number};
type ReturnSet = {
  returnedCatalogueId:string;owedProductId:string;crateTypeId:string;
  quantity:number;
  /** Numbers in ONE physically checked complete set, not a loose-bottle pool. */
  bottlesPerSet:readonly {bottleType:string;quantity:number}[];
};
type Available = {
  crates:Readonly<Record<string,number>>;
  bottles:Readonly<Record<string,number>>;
};
type Allocation = {
  returnedCatalogueId:string; owedProductId:string; crates:number;
  received: {crateTypeId:string;bottles:{bottleType:string;quantity:number}[]};
  settledBottles:number;
};
const count=(n:unknown):n is number => typeof n==="number"&&Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
const typeName=(name:unknown):name is string => typeof name==="string"&&name.trim().length>0&&name.length<=200;
const positive=(n:unknown):n is number => count(n)&&n>0;

/**
 * Plans only explicitly confirmed cross-size sets, after exact matches have
 * reserved their stock. Orders are explicit: each set names what came back
 * and which product it settles. No missing rule, incomplete set, or loose
 * bottle receives credit. This client-safe planner is not a ledger writer:
 * Postgres must verify the same scope, version, physical grouping and
 * remaining pieces in the sale transaction before enabling the feature.
 */
export function planCrossSizeReturnSets(input:{
  businessId:string; expectedPolicyRevision:number; policy:Policy;
  owed:readonly Owed[]; available:Available; sets:readonly ReturnSet[];
}):{ok:true;allocations:Allocation[]}|{ok:false;reason:"policy_changed"|"invalid_set"|"not_allowed"|"insufficient"} {
  const {businessId,expectedPolicyRevision,policy,owed,available,sets}=input;
  if(!isUuid(businessId)||businessId!==policy.businessId||!positive(expectedPolicyRevision)||expectedPolicyRevision!==policy.revision)
    return {ok:false,reason:"policy_changed"};
  if(sets.length>100||owed.length>100) return {ok:false,reason:"invalid_set"};
  const incoming=new Map<string,IncomingPackaging>();
  const outgoing=new Map<string,OwedPackaging>();
  const validPackaging=(p:Packaging)=>isUuid(p.crateTypeId)&&positive(p.pockets)&&p.pockets<=120;
  for(const row of policy.incomingPackaging) {
    if(!isUuid(row.catalogueId)||!validPackaging(row)||
      !row.bottleTypes.length||row.bottleTypes.some(type=>!typeName(type))||incoming.has(row.catalogueId))
      return {ok:false,reason:"policy_changed"};
    incoming.set(row.catalogueId,row);
  }
  for(const row of policy.owedPackaging) {
    if(!isUuid(row.productId)||!validPackaging(row)||outgoing.has(row.productId))
      return {ok:false,reason:"policy_changed"};
    outgoing.set(row.productId,row);
  }
  const targets=new Map<string,Owed>();
  for(const line of owed) {
    if(!isUuid(line.productId)||!count(line.crates)||!count(line.bottles)||targets.has(line.productId))
      return {ok:false,reason:"invalid_set"};
    targets.set(line.productId,{...line});
  }
  const crateRemaining=new Map(Object.entries(available.crates));
  const bottleRemaining=new Map(Object.entries(available.bottles));
  if([...crateRemaining.values(),...bottleRemaining.values()].some(n=>!count(n)))
    return {ok:false,reason:"invalid_set"};
  const allocations:Allocation[]=[];
  for(const set of sets) {
    const brought=incoming.get(set.returnedCatalogueId);
    const expected=outgoing.get(set.owedProductId);
    const target=targets.get(set.owedProductId);
    if(!brought||!expected||!target||brought.pockets===expected.pockets||
      brought.crateTypeId===expected.crateTypeId||set.crateTypeId!==brought.crateTypeId||
      !positive(set.quantity)||!set.bottlesPerSet.length||set.bottlesPerSet.length>brought.pockets)
      return {ok:false,reason:"invalid_set"};
    if(!policy.completeExchanges.some(rule=>rule.returnedCatalogueId===brought.catalogueId&&rule.owedProductId===expected.productId))
      return {ok:false,reason:"not_allowed"};
    const seen=new Set<string>();
    let filled=0;
    const received:Allocation["received"]["bottles"]=[];
    for(const entry of set.bottlesPerSet) {
      if(!brought.bottleTypes.includes(entry.bottleType)||seen.has(entry.bottleType)||
        !positive(entry.quantity)||entry.quantity>brought.pockets)
        return {ok:false,reason:"invalid_set"};
      filled+=entry.quantity;
      seen.add(entry.bottleType);
      const quantity=entry.quantity*set.quantity;
      if(!positive(quantity)) return {ok:false,reason:"invalid_set"};
      received.push({bottleType:entry.bottleType,quantity});
    }
    if(filled!==brought.pockets) return {ok:false,reason:"invalid_set"};
    const settledBottles=expected.pockets*set.quantity;
    if(!positive(settledBottles)) return {ok:false,reason:"invalid_set"};
    if((crateRemaining.get(brought.crateTypeId)??0)<set.quantity||
      target.crates<set.quantity||target.bottles<settledBottles||
      received.some(row=>(bottleRemaining.get(row.bottleType)??0)<row.quantity))
      return {ok:false,reason:"insufficient"};
    crateRemaining.set(brought.crateTypeId,(crateRemaining.get(brought.crateTypeId)??0)-set.quantity);
    for(const row of received) bottleRemaining.set(row.bottleType,(bottleRemaining.get(row.bottleType)??0)-row.quantity);
    target.crates-=set.quantity;
    target.bottles-=settledBottles;
    allocations.push({returnedCatalogueId:brought.catalogueId,owedProductId:expected.productId,crates:set.quantity,
      received:{crateTypeId:brought.crateTypeId,bottles:received},settledBottles});
  }
  return {ok:true,allocations};
}
