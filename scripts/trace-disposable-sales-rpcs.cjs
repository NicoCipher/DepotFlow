// Test-only preload. Collect RPC names and elapsed times, never headers or bodies.
'use strict';
const { channel } = require('node:diagnostics_channel');
const { appendFileSync } = require('node:fs');
const { performance } = require('node:perf_hooks');
const { dirname, resolve } = require('node:path');
const file = process.env.DEPOTFLOW_DISPOSABLE_SALES_RPC_TRACE;
if (file) {
  const origin = 'http://127.0.0.1:54321';
  if (process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY !== 'I_VERIFY_DISPOSABLE_LOOPBACK_ONLY' ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== origin || dirname(resolve(file)) !== '/tmp') {
    throw new Error('Sales RPC trace requires a disposable loopback API and /tmp output');
  }
  const allowed = new Set(['depot_original_checkout_access', 'check_business_deposit_sale_request', 'read_depot_original_checkout_preflight']);
  const requests = new WeakMap();
  channel('undici:request:create').subscribe(({ request }) => {
    if (request.origin !== origin || request.method !== 'POST') return;
    const prefix = '/rest/v1/rpc/';
    if (!request.path.startsWith(prefix)) return;
    const name = request.path.slice(prefix.length).split('?')[0];
    if (!allowed.has(name)) return;
    requests.set(request, { name, startMs: performance.now() });
  });
  const finish = (request, status) => {
    const entry = requests.get(request);
    if (!entry) return;
    requests.delete(request);
    appendFileSync(file, JSON.stringify({ name: entry.name, status, durationMs: Math.round(performance.now() - entry.startMs) }) + '\n', { mode: 0o600 });
  };
  channel('undici:request:headers').subscribe(({ request, response }) => finish(request, response.statusCode));
  channel('undici:request:error').subscribe(({ request }) => finish(request, 'network-error'));
}
