# Interrupted depot checkout

Only the nonlegacy depot checkout changes. It stores one request reference
per signed-in owner and depot in the browser profile, before sending the
sale. It does not store names, products, amounts or payment details there.
It uses Web Locks to prevent multiple tabs from claiming a new checkout
while an original request is unresolved. If writing that reference or locking
fails, the app does not send a new sale. The server also refuses to send a sale
  to the old database writer if the recovery migration is not available.

After reload, check the original request. A committed sale opens its existing
receipt even with the sales switch off. No receipt yet is not a failed sale.
The owner can explicitly close the request if it has not saved: PostgreSQL
serializes this against the writer. If the writer won, return the existing
receipt. If close won, the private fence blocks the original request even if
it reaches the server later. Status and close do not change money, stock or
committed receipts. An owner whose membership is no longer active cannot use
this path.

## Pilot conditions

- This recovery reference follows the same browser profile and site origin
  across reload and reauthentication. It does **not** follow a user to
  another device/profile, survive cleared storage, or detect a deliberate
  re-entry under a different sale reference. If the original profile is
  unavailable, stop and have an authorized operator reconcile the original
  depot ledger before anyone re-enters the sale.
- Rehearse loss after commit, reload and recovery with writes off, a late
  writer blocked by close, a close that waits for a real commit, and foreign
  and revoked owner denial on disposable PG17/GoTrue only. Verify exact
  stock, sale count and debt outcomes. Browser tests here cover Chromium;
  verify the actual pilot device/profile before authorizing daily operations.
- Review the new migration separately against the hosted ledger and schema.
  Install the reviewed database fence/RPC before any operational rollout, with
  nonlegacy sales off. No migration or UI deployment alone authorizes sales.
  Reconcile unresolved attempts before switching app versions. Keep the
  database fence and committed sale records intact even if turning sales off
  or rolling back the app. Do not remove fences or issue a new request merely
  because a save response was lost.
