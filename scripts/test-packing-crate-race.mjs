import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import EmbeddedPostgres from "embedded-postgres";

// Starts its own temporary loopback PostgreSQL server. No external URL accepted.
const sock = createServer().listen(0, "127.0.0.1");
await once(sock, "listening");
const port = sock.address().port;
await new Promise((resolve, reject) => sock.close(err => err ? reject(err) : resolve()));
const directory = await mkdtemp(join(tmpdir(), "depotflow-packing-race-"));
const pg = new EmbeddedPostgres({databaseDir: directory, user: "postgres", password: "disposable-fixture", port, persistent: false,
  onLog: () => {}, onError: (s) => console.error(s)});
let clients = [];
try {
  await pg.initialise();
  await appendFile(join(directory,"postgresql.conf"), "\nunix_socket_directories = ''\nlisten_addresses = '127.0.0.1'\n");
  await pg.start();
  clients = [pg.getPgClient(), pg.getPgClient(), pg.getPgClient()];
  await Promise.all(clients.map(c => c.connect()));
  const [a,b,observer] = clients;
  const key = (n) => "a7300000-0000-4000-9000-" + String(n).padStart(12,"0");
  const [depot, crate1, crate2, review1, review2] = [1,2,3,4,5].map(key);
  await observer.query(`
    create schema private;
    create role anon;
    create role authenticated;
    create role service_role;
    create table public.customers(business_id uuid not null, id uuid primary key, unique(business_id,id));
    create table public.crate_types(business_id uuid not null, id uuid primary key, name text not null default 'Packing crate', unique(business_id,id));
    create table public.sales(business_id uuid not null, id uuid primary key, customer_id uuid not null, unique(business_id,id));
    create table public.empty_crate_stock(business_id uuid not null, crate_type_id uuid not null,
      quantity integer not null check(quantity>=0), primary key(business_id,crate_type_id),
      foreign key(business_id,crate_type_id) references public.crate_types(business_id,id));
  `);
  await observer.query(await readFile(new URL("../docs/release-evidence/candidate-packing-crate-ledger.sql",import.meta.url),"utf8"));
  await observer.query("insert into public.crate_types(business_id,id) values ($1,$2),($1,$3)",[depot,crate1,crate2]);
  await observer.query("insert into public.empty_crate_stock values ($1,$2,1),($1,$3,1)",[depot,crate1,crate2]);
  const classify = (c, crate, review) => c.query(
    "select * from private.reclassify_packing_bare_crates($1,$2,$3,1,1)",[depot,review,crate]);
  const claimByPurchase = (c, crate) => c.query(
    "update public.empty_crate_stock set quantity=quantity-1 where business_id=$1 and crate_type_id=$2 and quantity>=1 returning quantity",[depot,crate]);
  const waitForBlock = async (waiting, blocking) => {
    for(let i=0;i<80;i++) {
      const {rows} = await observer.query("select $2::integer = any(pg_blocking_pids($1::integer)) as blocked",[waiting.processID,blocking.processID]);
      if(rows[0].blocked) return;
      await delay(20);
    }
    assert.fail("The two sessions did not actually contend for the same physical stock row");
  };

  await a.query("begin");
  assert.equal((await classify(a,crate1,review1)).rows[0].quantity,1);
  const purchase = claimByPurchase(b,crate1);
  await waitForBlock(b,a);
  await a.query("commit");
  assert.equal((await purchase).rowCount,0,"A concurrent purchase cannot spend the transferred crate");

  await a.query("begin");
  assert.equal((await claimByPurchase(a,crate2)).rows[0].quantity,0);
  const move = assert.rejects(classify(b,crate2,review2), e=>e.code==="40001");
  await waitForBlock(b,a);
  await a.query("commit");
  await move;
  const {rows} = await observer.query(
    `select e.crate_type_id, e.quantity as exact, coalesce(p.quantity,0) as packing
      from public.empty_crate_stock e left join private.packing_bare_crate_stock p
        using(business_id,crate_type_id) order by e.crate_type_id`);
  assert.deepEqual(rows,[{crate_type_id:crate1,exact:0,packing:1},{crate_type_id:crate2,exact:0,packing:0}]);
  console.log("Concurrent packing and purchase locks: only one claimant in both arrival orders.");
} finally {
  // Roll back before closing, including failures during the contention probe.
  if (clients[0]) await clients[0].query("rollback").catch(()=>{});
  await Promise.allSettled(clients.map(c=>c.end()));
  await pg.stop().catch(()=>{});
  await rm(directory,{recursive:true,force:true});
}
