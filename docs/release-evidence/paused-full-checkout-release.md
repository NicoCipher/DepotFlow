# Paused checkout schema bundle (unapplied)

This review artifact is outside `supabase/migrations`. It must not be run against a hosted database without release verification and approval. It installs the full checkout schema but does not select a pilot, activate a depot, post opening adjustments, or switch on sales or customer payments. It aborts if either broad switch is on.

The rehearsal found that the owner opening review depends on the private exact bare-crate audit table. The live read-only preflight confirmed that neither that table nor its companion objects exists yet. The assembled bundle therefore includes the existing verified bare-crate schema immediately before the handoff. It does not execute a crate transfer.

Disposable replay verified that the bundle installs as one transaction with checkout off, rejects an enabled broad gate, and rolls back all new objects after a forced error at the end. Separately, the [full app-to-Supabase run with patched dependencies](https://github.com/NicoCipher/DepotFlow/actions/runs/47699708306) passed on an Android-sized browser. The replay does not represent a physical Android test or a hosted deployment. Before release, review the exact hosted prerequisites, verified backup and recovery plan, signed-in Android check, fresh owner opening review and any movements since the count. Do not post a sample transaction to Walnik. Do not use the ordinary checkout form for historical book entries.

Bundle SHA-256: `44b4843f41396470016a1b6cec6c0b6f7170401f31672f1fd1dcff952e061e08`.
