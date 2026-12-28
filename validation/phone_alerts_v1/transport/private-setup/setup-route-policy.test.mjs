import assert from "node:assert/strict";
import test from "node:test";
import {setupRouteKind as route} from "./setup-route-policy.mjs";

const approvedOrigin = "https://disposable-review-123-3167.app.github.dev";
const fromPhone = { approvedOrigin, origin: approvedOrigin };
const preview = "/_depotflow/phone-alerts/preview";

test("allows only sign-in, signed preview and built asset paths for reads", () => {
  for (const method of ["GET","HEAD"]) {
    assert.equal(route({requestTarget:"/sign-in",method}), "sign-in-view");
    assert.equal(route({requestTarget:preview,method}), "signed-preview");
    assert.equal(route({requestTarget:"/_next/static/chunks/27ec43.js",method}), "build-static");
  }
});

test("only the staged synthetic sign-in POST accepts same-origin form data", () => {
  const ok = {method:"POST",requestTarget:"/sign-in",contentType:"application/x-www-form-urlencoded",...fromPhone};
  assert.equal(route(ok), "synthetic-sign-in");
  for (const update of [{origin:null},{origin:"https://example.test"},{requestTarget:preview},
    {method:"PUT"},{approvedOrigin:undefined},{contentType:"multipart/form-data; boundary=x"}]) {
    assert.equal(route({...ok,...update}), null);
  }
});

const blockedPaths = [
  "/", "/businesses/other", "/api", "/auth/v1/token", "/rest/v1/stock",
  "/_next/image", "/_next/static/chunks/../../secrets.js", "/_next/static/chunks/secret.json",
  "/_next/static/chunks/a%2f2.js", "//external.example/sign-in",
  "/sign-in?next=//external.example", "/sign-in#", "/sign-in ", "\\sign-in", preview+"?x=1",
  "/manifest.webmanifest", "/service-worker.js", "/_depotflow/phone-alerts/worker-v1.js",
  "/_depotflow/phone-alerts/subscribe", "/_depotflow/phone-alerts/outbox",
];
for (const requestTarget of blockedPaths) {
  test("does not forward " + requestTarget, () => {
    for (const method of ["GET","HEAD","POST","OPTIONS"]) {
      assert.equal(route({requestTarget,method,...fromPhone,contentType:"application/x-www-form-urlencoded"}),null);
    }
  });
}
