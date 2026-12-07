type Row = Record<string, unknown>;
const record=(raw:unknown):Row|null=>raw!==null&&typeof raw==="object"&&!Array.isArray(raw)?raw as Row:null;
const positive=(raw:unknown,max:number):raw is number=>typeof raw==="number"&&Number.isSafeInteger(raw)&&raw>0&&raw<=max;
const uuid=/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i;
const label=(raw:unknown):raw is string=>typeof raw==="string"&&raw.trim()===raw&&raw.length>0&&raw.length<=120&&!uuid.test(raw)&&![...raw].some(char=>char.charCodeAt(0)<32||char.charCodeAt(0)===127);

export type OwnerCompleteReturnReceipt = {
  received: {crateName:string;pockets:number;emptyBottles:{name:string;quantity:number}[]};
  settled: {drinkName:string;bottles:number};
};

/** Only for a previously authorized, persisted owner receipt. This projection
 * deliberately discards every database identifier and stock key. It does not
 * recompute the swap from today's rules or infer a deposit/credit. */
export function readOwnerCompleteReturnReceipt(value:unknown):OwnerCompleteReturnReceipt|null {
  const proof=record(value);
  if(!proof||!positive(proof.version,2147483647)) return null;
  const crate=record(proof.receivedCrate), settlement=record(proof.settled);
  if(!crate||!settlement||crate.quantity!==1||settlement.crates!==1||!label(crate.name)||
     !positive(crate.pockets,120)||!label(settlement.productName)||!positive(settlement.bottles,120)||
     crate.pockets===settlement.bottles||!Array.isArray(proof.receivedBottles)||
     !proof.receivedBottles.length||proof.receivedBottles.length>crate.pockets) return null;
  const used=new Set<string>(), emptyBottles:OwnerCompleteReturnReceipt["received"]["emptyBottles"]=[];
  for(const raw of proof.receivedBottles) {
    const bottles=record(raw);
    if(!bottles||!label(bottles.name)||!positive(bottles.quantity,crate.pockets)||
       typeof bottles.stockKey!=="string"||!bottles.stockKey||bottles.stockKey.length>120||
       used.has(bottles.stockKey)) return null;
    used.add(bottles.stockKey);
    emptyBottles.push({name:bottles.name,quantity:bottles.quantity});
  }
  if(emptyBottles.reduce((total,line)=>total+line.quantity,0)!==crate.pockets) return null;
  // Different catalogue IDs can legitimately have the same visible label.
  // Keep their saved quantities without ever printing the internal IDs.
  return {received:{crateName:crate.name,pockets:crate.pockets,emptyBottles},
    settled:{drinkName:settlement.productName,bottles:settlement.bottles}};
}
