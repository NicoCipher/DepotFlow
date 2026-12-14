import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const origin = "http://127.0.0.1:3000";

export async function rehearsePhoneAlerts({ page, foreignPage, business, owner, binding, sql }) {
  const url = origin + "/businesses/" + business;
  const region = page.getByRole("region", { name: "Phone alerts rehearsal" });
  const tables = "phone_fixture.consent";
  const scope = "depot_id='" + business + "' and owner_id='" + owner + "' and binding='" + binding + "'";
  const revision = () => sql("select revision::text || ':' || enabled::text from " + tables + " where " + scope);
  const queue = (episode, version) => sql(
    "insert into phone_fixture.outbox (depot_id,owner_id,binding,episode,consent_revision) values (" +
    ["'" + business + "'", "'" + owner + "'", "'" + binding + "'", "'" + episode + "'", version].join(",") + ")"
  );
  const committedClaim = (episode) => sql("begin; set local role service_role; select phone_fixture.claim('" +
    business + "','" + owner + "','" + binding + "','" + episode + "'); commit;", true);
  const consumed = (episode) => sql("select attempt_consumed from phone_fixture.outbox where " +
    scope + " and episode='" + episode + "'");
  const render = async () => {
    assert.equal((await page.goto(url))?.status(), 200);
  };

  // Explicit fixture mode without its disposable UI adapter is still inert.
  await render();
  assert.equal(await region.count(), 0);
  assert.equal(sql("select to_regclass('" + tables + "') is null"), "t");
  for (const name of ["../supabase/tests/fixtures/phone_alerts_durable.sql",
    "../supabase/tests/business-browser/phone_alerts_fixture_bridge.sql"]) {
    sql(readFileSync(new URL(name, import.meta.url), "utf8"));
  }
  // PostgREST reload is asynchronous; require the exact signed screen rather
  // than treating a missing fixture RPC as successful opt-in.
  for (let i = 0; i < 5; i++) {
    await render();
    if (await region.count()) break;
  }
  const enable = region.getByRole("button", { name: "Enable test alerts" });
  const disable = region.getByRole("button", { name: "Turn off test alerts" });
  await enable.waitFor();
  assert.equal(revision(), "");
  assert.equal(sql("select count(*) from phone_fixture.device"), "0");
  await enable.click();
  await disable.waitFor();
  assert.equal(revision(), "1:true");
  await render();
  await disable.waitFor(); // durable across navigation, not local browser state
  assert.deepEqual(await page.evaluate(async () =>
    (await navigator.serviceWorker.getRegistrations()).filter(reg => reg.scope.includes("phone-alerts")).map(reg => reg.scope)
  ), []);

  const delivered = [];
  const fakeTransport = (payload, key) => {
    assert.equal(key, "fixture-key-only");
    assert.deepEqual(payload, {
      title: "DepotFlow", body: "Open DepotFlow to see what needs attention.", path: "/businesses",
    });
    delivered.push(payload);
    throw new Error("synthetic unknown reply");
  };
  function runWorker(episode, transport) {
    // sql() waits for this independent psql session and its COMMIT. Never
    // call transport because SELECT emitted data if the session failed.
    const claim = committedClaim(episode);
    if (!claim) return false;
    transport(JSON.parse(claim), "fixture-key-only");
    return true;
  }

  const sent = randomUUID();
  queue(sent, 1);
  assert.throws(() => runWorker(sent, fakeTransport), /synthetic unknown reply/);
  assert.equal(consumed(sent), "t");
  assert.equal(runWorker(sent, fakeTransport), false);
  assert.equal(delivered.length, 1);

  // Attempt a foreign session replay of the live opt-out POST while its
  // revision is still current. It must not alter the exact consent row.
  let finishForeign;
  const foreign = new Promise(resolve => { finishForeign = resolve; });
  const attack = async (route) => {
    const req = route.request();
    const headers = req.headers();
    if (req.method() !== "POST" || !headers["next-action"]) { await route.continue(); return; }
    try {
      await foreignPage.context().request.post(url, {
        headers: { origin, accept: "text/x-component", "next-action": headers["next-action"],
          "content-type": headers["content-type"],
          ...(headers["next-router-state-tree"] ? { "next-router-state-tree": headers["next-router-state-tree"] } : {}) },
        data: req.postDataBuffer(),
        maxRedirects: 0, timeout: 10000,
      });
      assert.equal(revision(), "1:true");
      finishForeign(null);
      await route.continue();
    } catch (error) {
      finishForeign(error);
      await route.abort();
    }
  };
  const cancelled = randomUUID();
  queue(cancelled, 1);
  await page.route(url, attack);
  await disable.click();
  const foreignResult = await Promise.race([
    foreign, new Promise(resolve => setTimeout(() => resolve(new Error("No Server Action POST")), 15000)),
  ]);
  if (foreignResult) throw foreignResult;
  await enable.waitFor();
  await page.unroute(url, attack);
  assert.equal(revision(), "2:false");
  assert.equal(runWorker(cancelled, fakeTransport), false);
  assert.equal(consumed(cancelled), "f");

  await enable.click();
  await disable.waitFor();
  assert.equal(revision(), "3:true");
  const revoked = randomUUID();
  queue(revoked, 3);
  sql("update private.business_memberships set status='disabled' where business_id='" + business +
    "' and user_id='" + owner + "'");
  try {
    assert.equal(runWorker(revoked, fakeTransport), false);
    assert.equal(consumed(revoked), "f");
    assert.equal((await page.goto(url))?.status(), 404);
    assert.equal(await region.count(), 0);
  } finally {
    sql("update private.business_memberships set status='active' where business_id='" + business +
      "' and user_id='" + owner + "'");
  }
  assert.equal(runWorker(revoked, fakeTransport), false);
  assert.equal(delivered.length, 1);
  console.log("PASS: signed phone-alert opt-in/opt-out, foreign replay blocked, localhost PG claim and fake transport once, revoked owner held; no phone send.");
}
