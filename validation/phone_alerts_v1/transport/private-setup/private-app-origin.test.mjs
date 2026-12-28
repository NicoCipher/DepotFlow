import assert from "node:assert/strict";
import { test } from "node:test";
import { privateAppOrigin } from "./private-app-origin.mjs";

const name = "disposable-review-123";
const origin = `https://${name}-3167.app.github.dev`;
const app = { sourcePort: 3167, visibility: "private", browseUrl: origin };
const encode = JSON.stringify;

test("accept only the canonical private port; allow no ports before setup", () => {
  assert.equal(privateAppOrigin("[]", name, "before"), null);
  assert.equal(privateAppOrigin(encode([app]), name, "before"), origin);
  assert.equal(privateAppOrigin(encode([app]), name, "running"), origin);
  assert.equal(privateAppOrigin(encode([{...app, browseUrl: origin + "/"}]), name, "running"), origin);
});

const invalid = [
  "[]", "", "{", '{"ports":[]}', "[null]", encode([app, app]),
  encode([app, { sourcePort: 54321, visibility: "private" }]),
  encode([app, { sourcePort: 3000, visibility: "public" }]),
  ...["public", "org", "unknown", null].map(visibility => encode([{...app, visibility}])),
  ...[54322, "3167", null].map(sourcePort => encode([{...app, sourcePort}])),
  ...["http://disposable-review-123-3167.app.github.dev", null, origin + "?a=b",
    origin + ".example.test", origin + "/other", "https://other-3167.app.github.dev",
    origin + ":443", origin + "/#wrong"].map(browseUrl => encode([{...app, browseUrl}])),
];
for (const [i, raw] of invalid.entries()) {
  test(`reject invalid active port evidence ${i + 1}`, () => {
    assert.throws(() => privateAppOrigin(raw, name, "running"));
    if (raw !== "[]") assert.throws(() => privateAppOrigin(raw, name, "before"));
  });
}
test("reject missing or hostile pin and unspecified phase", () => {
  for (const candidate of [undefined, "", "other", "wrong.name", "-wrong", "wrong-", "A9", name.repeat(5)]) {
    if (candidate !== "other") assert.throws(() => privateAppOrigin("[]", candidate, "before"));
    assert.throws(() => privateAppOrigin(encode([app]), candidate, "running"));
  }
  assert.throws(() => privateAppOrigin("[]", name, "unknown"));
});
