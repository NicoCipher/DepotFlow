// Setup-only check. Input must come from successful authenticated GitHub CLI
// "codespace ports --json browseUrl,sourcePort,visibility"; never browser input.
const codespaceName = /^[a-z0-9](?:[a-z0-9-]{0,55}[a-z0-9])?$/;
const appPort = 3167;

export function privateAppOrigin(raw, approvedName, phase) {
  if (typeof approvedName !== "string" ||
      !codespaceName.test(approvedName) ||
      (phase !== "before" && phase !== "running") ||
      typeof raw !== "string" || raw.length > 16384) {
    throw new Error("Invalid private preview scope.");
  }
  let entries;
  try { entries = JSON.parse(raw); }
  catch { throw new Error("Could not verify Codespaces forwarded ports."); }
  if (!Array.isArray(entries)) throw new Error("Unexpected port inventory.");
  if (phase === "before" && entries.length === 0) return null;
  const entry = entries[0];
  const origin = `https://${approvedName}-${appPort}.app.github.dev`;
  if (entries.length !== 1 ||
      !entry || entry.sourcePort !== appPort || entry.visibility !== "private" ||
      (entry.browseUrl !== origin && entry.browseUrl !== `${origin}/`)) {
    throw new Error("Expected only the private DepotFlow app port.");
  }
  return origin;
}
