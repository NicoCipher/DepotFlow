import assert from "node:assert/strict";
import {test} from "node:test";
import {readPendingCount,reconcileRejectedCount,recoverCount,stageCount} from "./pending-count.ts";

const uuid=(n:number)=>`89c00000-0000-4000-9000-${String(n).padStart(12,"0")}`;
const scope={businessId:uuid(21),ownerId:uuid(1)};
const count={requestId:uuid(101),crateTypeId:uuid(31),businessDate:"2026-12-18",previous:0,quantity:3};
const receipt={...count,status:"saved"};
const memory=()=>{
  const values=new Map<string,string>();
  return {values,getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);},removeItem:(k:string)=>{values.delete(k);}};
};
const locks={
  request:async(_k:string,_o:unknown,callback:()=>void)=>callback(),
} as unknown as Pick<LockManager,"request">;

test("only one same-depot tab can stage a pending write; missing locks or storage denies",async()=>{
  const storage=memory();
  assert.equal(await stageCount(scope,storage,null,count),false);
  const broken={...storage,setItem:()=>{throw Error("disk");}};
  assert.equal(await stageCount(scope,broken,locks,count),false);
  const result=await Promise.all([stageCount(scope,storage,locks,count),stageCount(scope,storage,locks,{...count,requestId:uuid(102)})]);
  assert.deepEqual(result,[true,false]);
  assert.deepEqual(readPendingCount(scope,storage),{kind:"pending",count});
});

test("reopening after a lost response verifies the original ID, never resends a count",async()=>{
  const storage=memory();
  assert.equal(await stageCount(scope,storage,locks,count),true);
  assert.deepEqual(await recoverCount(scope,storage,locks,async id=>{
    assert.equal(id,count.requestId);return receipt;
  }),{kind:"saved",count,deviceCleared:true});
  assert.deepEqual(readPendingCount(scope,storage),{kind:"none"});
});

test("unknown, uncertain session and mismatch retain the original draft",async()=>{
  const storage=memory();await stageCount(scope,storage,locks,count);
  for(const read of [async()=>({status:"unknown"}),async()=>{throw Error("sign in");}, async()=>({...receipt,quantity:8})]){
    assert.deepEqual(await recoverCount(scope,storage,locks,read),{kind:"uncertain"});
    assert.equal(readPendingCount(scope,storage).kind,"pending");
  }
});

test("depot or owner switch never probes another pending request and malformed data stays held",async()=>{
  const storage=memory();await stageCount(scope,storage,locks,count);
  const query=async()=>{assert.fail("Must not read a different request");};
  assert.deepEqual(await recoverCount({...scope,ownerId:uuid(2)},storage,locks,query),{kind:"none"});
  assert.deepEqual(await recoverCount({...scope,businessId:uuid(22)},storage,locks,query),{kind:"none"});
  const [k]=storage.values.keys();storage.setItem(k,"broken");
  assert.deepEqual(await recoverCount(scope,storage,locks,query),{kind:"held"});
  assert.equal(await stageCount(scope,storage,locks,{...count,requestId:uuid(102)}),false);
});

test("failed cleanup cannot invalidate a verified receipt or free a pending write",async()=>{
  const storage=memory();await stageCount(scope,storage,locks,count);
  const retained={...storage,removeItem:()=>{throw Error("blocked");}};
  assert.deepEqual(await recoverCount(scope,retained,locks,async()=>receipt),{kind:"saved",count,deviceCleared:false});
  assert.equal(readPendingCount(scope,storage).kind,"pending");
});

test("an earlier receipt lookup cannot clear a newer request staged by another tab",async()=>{
  const storage=memory();await stageCount(scope,storage,locks,count);
  const newer={...count,requestId:uuid(103),previous:3,quantity:8};
  const oldCheck=await recoverCount(scope,storage,locks,async()=>{
    assert.equal((await recoverCount(scope,storage,locks,async()=>receipt)).kind,"saved");
    assert.equal(await stageCount(scope,storage,locks,newer),true);
    return receipt;
  });
  assert.deepEqual(oldCheck,{kind:"saved",count,deviceCleared:false});
  assert.deepEqual(readPendingCount(scope,storage),{kind:"pending",count:newer});
});

test("calendar errors neither reserve an uncheckable request nor unlock damaged storage",async()=>{
  const storage=memory();
  for (const businessDate of ["2027-02-29","2026-06-31","2026-13-01","0000-01-01"]) {
    assert.equal(await stageCount(scope,storage,locks,{...count,businessDate}),false);
    assert.equal(storage.values.size,0);
  }
  assert.equal(await stageCount(scope,storage,locks,{...count,businessDate:"2028-02-29"}),true);
  const [id]=storage.values.keys();
  storage.setItem(id,JSON.stringify({key:id,count:{...count,businessDate:"2026-02-30"}}));
  assert.deepEqual(readPendingCount(scope,storage),{kind:"held"});
  assert.equal(await stageCount(scope,storage,locks,count),false);
});

test("owner and depot UUID letter case cannot create a second reservation",async()=>{
  const storage=memory();
  assert.equal(await stageCount(scope,storage,locks,count),true);
  for(const alternate of [
    {...scope,ownerId:scope.ownerId.toUpperCase()},
    {...scope,businessId:scope.businessId.toUpperCase()},
  ]){
    assert.equal(await stageCount(alternate,storage,locks,{...count,requestId:uuid(104)}),false);
    assert.deepEqual(readPendingCount(alternate,storage),{kind:"pending",count});
  }
  assert.equal(storage.values.size,1);
});

test("acknowledged stale count only clears after the exact committed closure",async()=>{
  const storage=memory(), reviewed={...count,previous:20,quantity:17};
  assert.equal(await stageCount(scope,storage,locks,reviewed),true);
  const closed={status:"closed",requestId:reviewed.requestId,businessId:scope.businessId};
  for(const invalid of [async()=>({status:"unknown"}),async()=>{throw Error("lost");},
    async()=>({...closed,requestId:uuid(999)}),async()=>({...closed,businessId:uuid(22)})]){
    assert.deepEqual(await reconcileRejectedCount(scope,storage,locks,reviewed,invalid),{kind:"uncertain"});
    assert.deepEqual(readPendingCount(scope,storage),{kind:"pending",count:reviewed});
  }
  assert.deepEqual(await reconcileRejectedCount(scope,storage,locks,reviewed,async id=>{
    assert.equal(id,reviewed.requestId);return closed;
  }),{kind:"closed",deviceCleared:true});
  assert.deepEqual(readPendingCount(scope,storage),{kind:"none"});
});

test("a committed save that won the closure race recovers exact receipt instead",async()=>{
  const storage=memory();await stageCount(scope,storage,locks,count);
  const recorded={...count,businessId:scope.businessId,status:"recorded"};
  assert.deepEqual(await reconcileRejectedCount(scope,storage,locks,count,async()=>({...recorded,quantity:9})),{kind:"uncertain"});
  assert.deepEqual(await reconcileRejectedCount(scope,storage,locks,count,async()=>recorded),
    {kind:"saved",count,deviceCleared:true});
  assert.deepEqual(readPendingCount(scope,storage),{kind:"none"});
});

test("stale acknowledgement never closes or clears a newer local request",async()=>{
  const storage=memory();await stageCount(scope,storage,locks,count);
  const newer={...count,requestId:uuid(110),previous:3,quantity:8};
  const result=await reconcileRejectedCount(scope,storage,locks,count,async()=>{
    await recoverCount(scope,storage,locks,async()=>receipt);
    await stageCount(scope,storage,locks,newer);
    return {status:"closed",businessId:scope.businessId,requestId:count.requestId};
  });
  assert.deepEqual(result,{kind:"closed",deviceCleared:false});
  assert.deepEqual(readPendingCount(scope,storage),{kind:"pending",count:newer});
  assert.deepEqual(await reconcileRejectedCount(scope,storage,locks,count,async()=>{
    assert.fail("A newer active draft cannot receive an old close");}),{kind:"uncertain"});
  assert.deepEqual(readPendingCount(scope,storage),{kind:"pending",count:newer});
});


test("lost closure acknowledgement retains pending until read proves the exact persisted fence",async()=>{
  const storage=memory();await stageCount(scope,storage,locks,count);
  assert.deepEqual(await reconcileRejectedCount(scope,storage,locks,count,async()=>{throw Error("lost");}),{kind:"uncertain"});
  assert.equal(readPendingCount(scope,storage).kind,"pending");
  const closed={status:"closed",businessId:scope.businessId,requestId:count.requestId};
  assert.deepEqual(await recoverCount(scope,storage,locks,async()=>({...closed,businessId:uuid(22)})),{kind:"uncertain"});
  assert.deepEqual(await recoverCount(scope,storage,locks,async()=>closed),{kind:"closed",deviceCleared:true});
  assert.equal(readPendingCount(scope,storage).kind,"none");
});
