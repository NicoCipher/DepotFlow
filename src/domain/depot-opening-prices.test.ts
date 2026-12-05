import {test} from "node:test";
import assert from "node:assert/strict";
import {openingPricePackLabel,parseOpeningPrice,parseOpeningPriceDrafts} from "./depot-opening-prices.ts";
const id="ab940000-0000-4000-8000-000000000002";
const row={id,name:"Goldberg",units:12,kind:"crate",needsReview:false,basisChanged:false,revision:null,cost:null,selling:null,loose:null};
const plan={selectionRevision:id,rows:[row]};
test("selling uses positive ₦50 steps; cost uses nonnegative whole naira",()=>{
 assert.equal(parseOpeningPrice(" 12000 "),12000);
 assert.equal(parseOpeningPrice("0",true),0);
 assert.equal(parseOpeningPrice("11013",true),11013);
 assert.equal(parseOpeningPrice("",true),null);
 for(const input of ["","0","00","1101","12.5","1e3","-1","2147483648"]) assert.equal(parseOpeningPrice(input),null);
});
test("verified pack labels distinguish bottles from cans",()=>{
 assert.deepEqual(openingPricePackLabel("crate"),{pack:"crate",unit:"bottle"});
 assert.deepEqual(openingPricePackLabel("carton_cans"),{pack:"carton",unit:"can"});
});
test("a price with no revision cannot be displayed as saved",()=>{
 assert.ok(parseOpeningPriceDrafts(plan));
 assert.equal(parseOpeningPriceDrafts({...plan,rows:[{...row,selling:12000}]}),null);
 assert.equal(parseOpeningPriceDrafts({...plan,rows:[row,row]}),null);
});
