import { test } from "node:test";
import assert from "node:assert/strict";
import { depotLaunchProgress, launchStepLabels } from "./depot-launch-progress.ts";

test("saved counts and prices do not finish depot setup", () => {
  assert.equal(launchStepLabels.length, 7);
  const progress = depotLaunchProgress([true,true,true,true], false,false);
  assert.equal(progress.completed, 4);
  assert.equal(progress.next, 4);
});

test("receipts advance progress through stock and empty returns but do not open sales", () => {
  const unknown = [false,false,false,false] as const;
  assert.equal(depotLaunchProgress(unknown,false,true).completed, 0);
  assert.deepEqual(depotLaunchProgress(unknown,true,false),
    {done:[true,true,true,true,true,false,false],completed:5,next:5});
  assert.deepEqual(depotLaunchProgress(unknown,true,true),
    {done:[true,true,true,true,true,true,false],completed:6,next:6});
});
