# Exact empty-crate count recovery (#113)

If a depot owner loses the response to a physical crate count, the app needs to check the original request instead of comparing today's stock or retrying a write. The historical count is not the same as crates currently on hand. This is a candidate read contract only; no new app route, tenant switch, migration, or stock adjustment.

- Use the same depot and persisted request ID after reload or reauthentication. Only the active nonlegacy depot owner who recorded the count can recover its dated result, even when count writes are paused.
- `recorded` is only the immutable exact count event, with original crate ID, prior quantity, counted quantity and business date. Do not use current quantity as evidence.
- `unresolved` means no proof yet. A late save might still commit. Keep the same reference visible and pinned; do not mark rejected or issue a new request automatically.
- A denied lookup or missing capability leaves the pending count intact. It does not open any stock or tenant gate.

Local verification: replayed existing application migrations through `20261117040000_grant_authenticated_tenant_owner_rpcs.sql` in disposable PostgreSQL 17, with the existing bootstrap/guard fixtures. Applied the candidate there only; appended `verify-check-business-empty-crate-count.sql` before the final rollback of `supabase/tests/tenant_empty_crate_count_atomic.sql`. Both historical count results and fresh stock remain separate after the write gate pauses. Other depots and revoked owners are denied. No hosted database or customer fixture.

Next: integrate a default-off active-depot Count empties flow and dated Empties Activity receipt; prove cross-tab and lost-response recovery with a signed-in browser fixture before release.
## Dated Empties Activity (read-only candidate)

The owner-only candidate lists previously recorded ordinary crate counts. It preserves the saved business date, entry timestamp, exact crate and ordinary stock variance even when the write gate is off. Newest business days sort first; stable request IDs break ties without skipping or repeating counts. This does not show total physical crates or a packing reserve and does not read customer, unopened count attempts, or loose-bottle records. It adds no write access, policy, index, app route, or enrolment. The SQL fixture checks the page boundary with 25 tied saved rows, date fidelity, cursor validation, permissions and revocation. Both candidate read functions disappear when the rehearsal rolls back. Ordinary UI and rollout remain unfinished.
