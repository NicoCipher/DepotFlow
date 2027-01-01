import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

test("Next runtime guard isolates the Node reporter before the monitoring policy runs", async t => {
  const source = await readFile(new URL("../instrumentation.ts", import.meta.url), "utf8");
  const root = await mkdtemp(join(tmpdir(), "depotflow-instrumentation-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const modules = join(root, "lib", "monitoring");
  await mkdir(modules, { recursive: true });
  await writeFile(join(root, "package.json"), '{"type":"module"}');

  // Deliberately allow the runtime policy so it cannot mask a missing build
  // guard. The disposable module tree contains no SDK or network transport.
  await writeFile(join(modules, "environment.ts"), "export function serverMonitoringDsn() { return true; }");
  const observer = join(modules, "observer.ts");
  await writeFile(observer, "export const state = { loads: 0, calls: [] };");
  await writeFile(join(modules, "server.ts"), `
    import { state } from "./observer.ts";
    state.loads++;
    export async function captureServerError(...args) {
      state.calls.push(args);
      throw new Error("synthetic reporter failure");
    }
  `);
  const { state } = await import(pathToFileURL(observer).href);
  const error = new Error("synthetic");
  for (const runtime of ["edge", "nodejs"]) {
    // Model Next's literal substitution without changing process.env.
    const entry = join(root, runtime + ".ts");
    await writeFile(entry, source.replaceAll("process.env.NEXT_RUNTIME", JSON.stringify(runtime)));
    const { onRequestError } = await import(pathToFileURL(entry).href);
    await onRequestError(error, { path: "private" }, { routeType: "action", routePath: "private" });
    assert.equal(state.loads, runtime === "edge" ? 0 : 1);
    assert.deepEqual(state.calls, runtime === "edge" ? [] : [[error, "action"]]);
  }
});
