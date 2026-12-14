import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// In-memory only. Optionally point to an exact checked-out app revision,
// while taking the draft and its tests from the revision this script is in.
const draft = fileURLToPath(new URL("../", import.meta.url));
const source = process.argv[2] ? resolve(process.argv[2]) : draft;
const db = new PGlite();
const apply = async (root, file) => {
  try {
    await db.exec(await readFile(resolve(root, file), "utf8"));
  } catch (error) {
    throw new Error(`${file}: ${error.message}`, { cause: error });
  }
};
try {
  await apply(source, "supabase/tests/bootstrap.sql");
  const history = resolve(source, "supabase/migrations");
  const writerTip = "20261115200035_validate_tenant_foreign_keys.sql";
  const migrations = (await readdir(history)).filter(file => file.endsWith(".sql")).sort();
  if (!migrations.includes(writerTip)) throw new Error("Tenant writer rehearsal tip missing");
  for (const file of migrations) {
    if (file > writerTip) break;
    // The final legacy creation cutover is intentionally outside this lane.
    if (file === "20261018124000_finalize_legacy_creation_api_cutover.sql") continue;
    if (file === "20261030100000_revoke_client_maintenance_privileges.sql") {
      await apply(source, "supabase/tests/fixtures/tenant_client_maintenance_acl_before.sql");
    }
    await apply(history, file);
  }
  await apply(draft, "docs/release-evidence/candidate-packing-crate-ledger.sql");
  const fixture = await readFile(resolve(source, "supabase/tests/tenant_business_sales.sql"), "utf8");
  const boundary = "do $default_off$";
  if (!fixture.includes(boundary)) throw new Error("Tenant fixture boundary changed");
  // Reuse the two independent depot owners and products from ordinary sale
  // verification, without installing the separate exact-pricing candidates.
  const preamble = fixture.split(boundary)[0].split("\n")
    .filter(line => !line.startsWith("\\ir")).join("\n");
  await db.exec(preamble);
  await apply(draft, "docs/release-evidence/verify-packing-real-writer.sql");
  console.log("Replayed actual tenant writer: one drink/packing save, same receipt on retry, no partial sale on unavailable packing.");
} finally {
  await db.close();
}
