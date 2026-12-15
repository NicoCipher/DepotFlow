# Private Codespaces setup launcher (held)

Launcher proof only. Requires an independently verified exact owner, repo, source commit, current no-overage budget and included headroom, no inherited application credentials, and a creator-private app port. A new, uniquely scoped local bridge binds backend ports to loopback, stages repository migrations in a temporary unlinked project, and uses synthetic Auth and one exact test depot. The sole setup view has no permission prompt, notification worker, subscription or transport. Request body, session, launch and port checks expire. No production credentials, schemas, async launch, billing changes, publishing, push or real device settings are included.

Do not run from the existing checkout pilot or present a URL until the exact private origin, local-only database bindings and signed/anonymous behavior have been verified on the intended Codespace. Code CI validates syntax plus fail-closed metadata/port/lease paths. It intentionally does not allocate a hosted Codespace, prove the GitHub token's Codespaces scopes, connect to a production DB, or send a message. Separate approval is still required for later device consent and a single actual send.

## Failure receipt before teardown

The shell still reports `DEPOTFLOW_SETUP_FAILED` and its fixed startup phase.
If the approved Node entry emitted a safe failure receipt, the shell additionally
reports `DEPOTFLOW_SETUP_NODE_FAILED phase=… reason=…`. A dedicated private
file descriptor carries a single exact allowlisted pair. Raw stderr, exception
text, paths, host names, tokens, passwords, and extra lines are not forwarded.
An abrupt runtime failure without a valid receipt stays at `private_listener`.
The receipt identifies the failed prerequisite, not a reason to bypass it.

If the HTTPS staging path bound a loopback listener but its private login file
could not be created, the entry closes that listener immediately before
restoring its disposable fixture gate. Nothing is left waiting for lease
expiry. The test injects invalid port/status metadata and a failed exclusive
login write using the real loopback Node entry and synthetic dependencies.
This does not diagnose a previous Codespace failure retroactively or verify a
physical phone. No enrollment, push or production configuration is involved.

The launcher no longer redirects the full CLI status into a file. It reads at most
16 KiB from a private pipe, checks only the two exact loopback URLs and expected
key formats, and atomically publishes just those four values as an exclusive
owner-only record. The reader refuses symlinks, non-files, non-private or foreign
records, and oversize or changing lengths; a FIFO cannot stall its metadata check.
Only fixed open/type/access/size/read/publish reasons reach the operator. This
removes failure modes before the listener; it does not prove which of them caused
the stopped Codespace's original `local_status record_invalid` result.
