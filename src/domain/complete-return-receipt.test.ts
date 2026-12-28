import test from "node:test";
import assert from "node:assert/strict";
import {readOwnerCompleteReturnReceipt} from "./complete-return-receipt.ts";

const proof={
 version:1,
 receivedCrate:{id:"0e652892-512b-4c7e-904c-ea5b20ceb3b9",name:"NB crate",quantity:1,pockets:20},
 receivedBottles:[{stockKey:"catalogue-bottle:d750a597-8323-4af7-b9dc-7067bdd8c346",name:"Star Radler",quantity:20}],
 settled:{sealedLine:"a5a88718-5fb3-488f-aea4-5271e535607e",productName:"Goldberg 60 cl",crates:1,bottles:12},
};
test("owner sees saved physical return and smaller settlement with no internal identifiers or cash adjustment",()=>{
 assert.deepEqual(readOwnerCompleteReturnReceipt({...proof,deposit:1000}),{
  received:{crateName:"NB crate",pockets:20,emptyBottles:[{name:"Star Radler",quantity:20}]},
  settled:{drinkName:"Goldberg 60 cl",bottles:12}
 });
});
test("multiple bottle types retain the identity and quantity saved at posting",()=>{
 assert.deepEqual(readOwnerCompleteReturnReceipt({...proof,receivedBottles:[
  {stockKey:"one",name:"Bottle one",quantity:11},{stockKey:"two",name:"Bottle two",quantity:9}
 ]})?.received.emptyBottles,[{name:"Bottle one",quantity:11},{name:"Bottle two",quantity:9}]);
});
test("partial, overfilled, duplicate, or incorrectly shaped data cannot be shown as a complete swap",()=>{
 for(const bad of [null,[],{}, {...proof,version:0}, {...proof,settled:{...proof.settled,bottles:20}},
  {...proof,receivedBottles:[{...proof.receivedBottles[0],quantity:19}]},
  {...proof,receivedBottles:[{...proof.receivedBottles[0],quantity:21}]},
  {...proof,receivedBottles:Array(2).fill({...proof.receivedBottles[0],quantity:10})},
  {...proof,receivedCrate:{...proof.receivedCrate,name:proof.receivedCrate.id}},
  {...proof,receivedCrate:{...proof.receivedCrate,name:"NB\ncrate"}}
 ]) assert.equal(readOwnerCompleteReturnReceipt(bad),null);
});
