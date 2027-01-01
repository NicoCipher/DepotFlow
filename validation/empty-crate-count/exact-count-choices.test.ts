import assert from "node:assert/strict";
import {test} from "node:test";
import {exactCountChoices} from "./exact-count-choices.ts";
const id=(n:number)=>"89c00000-0000-4000-9000-"+String(n).padStart(12,"0");
const business=id(21);
const catalogue=[
  {business_id:business,id:id(31),name:"Goldberg 12",pocket_count:12,is_legacy:false},
  {business_id:business,id:id(32),name:"Heineken 12",pocket_count:12,is_legacy:false},
  {business_id:business,id:id(33),name:"Tiger 20",pocket_count:20,is_legacy:false},
];
const stock=[
  {business_id:business,crate_type_id:id(31),quantity:20},
  {business_id:business,crate_type_id:id(32),quantity:0},
];
test("same sized branded crates are separate and absence differs from recorded zero",()=>{
  assert.deepEqual(exactCountChoices(business,catalogue,stock)?.map(x=>[x.name,x.quantity]),
    [["Goldberg 12",20],["Heineken 12",0],["Tiger 20",null]]);
});
test("incomplete and failed reads never fabricate a zero balance",()=>{
  assert.equal(exactCountChoices(business,null,stock),null);
  assert.equal(exactCountChoices(business,catalogue,null),null);
  assert.equal(exactCountChoices(business,Array(250).fill(catalogue[0]),stock),null);
  assert.equal(exactCountChoices(business,catalogue,Array(250).fill(stock[0])),null);
});
test("duplicate, foreign, negative, orphan and legacy identities hold the entire count choice list",()=>{
  for(const invalid of [[...stock,stock[0]],[{...stock[0],business_id:id(22)}],
    [{...stock[0],quantity:-1}],[{...stock[0],crate_type_id:id(99)}]]){
    assert.equal(exactCountChoices(business,catalogue,invalid),null);
  }
  assert.equal(exactCountChoices(business,[{...catalogue[0],is_legacy:true}],[]),null);
  assert.equal(exactCountChoices(business,[...catalogue,{...catalogue[0],id:catalogue[0].id.toUpperCase()}],stock),null);
});
