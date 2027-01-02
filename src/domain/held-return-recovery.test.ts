import {test} from "node:test";
import assert from "node:assert/strict";
import {isHeldV2Return,matchesHeldV2Receipt,heldReturnClaimStillMatches} from "./held-return-recovery.ts";
const held={requestId:"8f050000-0000-4000-8000-000000000001",date:"2027-01-02",version:2 as const,plan:{complete:[],bare:[{crateId:"8f040000-0000-4000-8000-000000000001",quantity:4}],loose:[],credits:[]},crateCredit:{crateId:"8f040000-0000-4000-8000-000000000001",expectedOwed:5,quantity:2}};
test("recovery binds the checked UUID and typed exact credited crate count",()=>{
 assert.ok(isHeldV2Return(held));
 assert.ok(matchesHeldV2Receipt({requestId:held.requestId,stockPostingVersion:2,crateCredit:2,crateRemaining:3},held));
 for(const dto of [null,{requestId:held.requestId,stockPostingVersion:2},{requestId:held.requestId,stockPostingVersion:1,crateCredit:2,crateRemaining:3},{requestId:held.requestId,stockPostingVersion:2,crateCredit:2,crateRemaining:4}])assert.equal(matchesHeldV2Receipt(dto,held),false);
 assert.equal(isHeldV2Return({...held,plan:{...held.plan,bare:[{...held.plan.bare[0],quantity:0}]}}),false);
 assert.equal(isHeldV2Return({...held,crateCredit:{...held.crateCredit,quantity:6}}),false);
 assert.equal(isHeldV2Return({...held,agreement:{}}),false);
});
test("a positive late reply cannot clear a different body or a reused claim",()=>{
 const a="a".repeat(32),b="b".repeat(32);
 assert.ok(heldReturnClaimStillMatches("body",a,"body",a));
 assert.equal(heldReturnClaimStillMatches("changed",a,"body",a),false);
 assert.equal(heldReturnClaimStillMatches("body",b,"body",a),false);
 assert.equal(heldReturnClaimStillMatches(null,a,"body",a),false);
 assert.equal(heldReturnClaimStillMatches("historic",null,"historic",null),false);
 assert.equal(heldReturnClaimStillMatches("body","bad","body","bad"),false);
});
