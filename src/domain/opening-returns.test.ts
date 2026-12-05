import {test} from "node:test";
import assert from "node:assert/strict";
import {parseOpeningReturns, parseReturnQuantity, summarizeReturns} from "./opening-returns.ts";
const revision = "ab940000-0000-4000-8000-000000000002";
const bottle = "bottle:" + revision;
const base = {version:1,revision,legacyNeedsRecount:false,options:[{key:bottle,brewery:"NB",kind:"bottle",label:"Goldberg"}]};
test("empty brewery is explicitly checked, not the same as missing",()=>{
 const parsed=parseOpeningReturns({...base,counts:{NB:{},GN:{}}});
 assert.ok(parsed);assert.deepEqual(Object.keys(parsed.counts),["NB","GN"]);
 assert.equal(parseOpeningReturns({...base,counts:{}}),null);
});
test("wrong brewery, duplicate option, and malformed counts fail closed",()=>{
 assert.equal(parseOpeningReturns({...base,counts:{GN:{[bottle]:6}}}),null);
 assert.equal(parseOpeningReturns({...base,counts:{NB:{[bottle]:6}},options:[...base.options,...base.options]}),null);
 assert.equal(parseOpeningReturns({...base,counts:{NB:{[bottle]:-1}}}),null);
 assert.equal(parseReturnQuantity(""),null);assert.equal(parseReturnQuantity("0"),0);assert.equal(parseReturnQuantity("1.5"),null);
});
test("part crates and unlike loose bottles do not make complete returns",()=>{
 assert.deepEqual(summarizeReturns({NB:{"crate:nb12":1,"crate:nb-radler20":1,[bottle]:6,"bottle:radler":10}}),{complete:0,crate:2,bottle:16});
});
