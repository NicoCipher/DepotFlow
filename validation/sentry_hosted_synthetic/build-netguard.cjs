const net = require("node:net");
const dns = require("node:dns");
const fs = require("node:fs");
const local = h => h === undefined || ["127.0.0.1", "::1", "localhost", "0.0.0.0", "::"].includes(h);
function forbid(host) {
  if (local(host)) return;
  fs.appendFileSync(process.env.DF_NETWORK_PROOF, "nonloopback-blocked\n", { mode: 0o600 });
  throw new Error("Non-loopback denied by disposable test guard");
}
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  let opts = args[0];
  if (Array.isArray(opts)) opts = opts[0];
  if (typeof opts === "object" && opts !== null) forbid(opts.host);
  else if (typeof opts === "number") forbid(typeof args[1] === "string" ? args[1] : undefined);
  // Unix domain sockets are local.
  return connect.apply(this, args);
};
const lookup = dns.lookup;
dns.lookup = function(host, ...args) { forbid(host); return lookup.call(this, host, ...args); };
const plookup = dns.promises.lookup;
dns.promises.lookup = async function(host, ...args) { forbid(host); return plookup.call(this, host, ...args); };
