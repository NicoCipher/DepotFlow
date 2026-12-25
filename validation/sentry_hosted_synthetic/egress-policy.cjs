const URL = require("node:url").URL;
function dsnCoordinates(dsn, project) {
  if (typeof dsn !== "string" || !/^\d+$/.test(project)) throw new Error("Invalid approved DSN input");
  if (!/^https:\/\/[\da-f]{32}@o\d+\.ingest(?:\.[a-z]{2})?\.sentry\.io\/\d+$/i.test(dsn)) throw new Error("Invalid approved DSN input");
  const u = new URL(dsn);
  if (u.pathname !== "/" + project || u.protocol !== "https:" || u.port || u.password || u.search || u.hash) throw new Error("Project identity does not match");
  return { host:u.hostname, key:u.username, project };
}
function permittedPost(options, expected) {
  if (!options || typeof options !== "object" || options instanceof URL) return false;
  if (options.protocol !== "https:" || options.method !== "POST" ||
      options.hostname !== expected.host || ![undefined,null,"",443,"443"].includes(options.port) ||
      options.rejectUnauthorized === false || options.socketPath || options.createConnection || options.checkServerIdentity || typeof options.path !== "string") return false;
  let path;
  try { path = new URL(options.path, "https://" + expected.host); } catch { return false; }
  if (path.origin !== "https://" + expected.host || path.pathname !== "/api/" + expected.project + "/envelope/" || path.hash) return false;
  const p = path.searchParams;
  if (p.getAll("sentry_key").length !== 1 || p.get("sentry_key") !== expected.key ||
      p.getAll("sentry_version").length !== 1 || p.get("sentry_version") !== "7") return false;
  if ([...p.keys()].some(k=>!["sentry_key","sentry_version","sentry_client"].includes(k)) ||
      p.getAll("sentry_client").length > 1) return false;
  return true;
}
module.exports = { dsnCoordinates, permittedPost };
