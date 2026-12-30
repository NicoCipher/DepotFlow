# Pack empty sets

An owner expands the brewery on Empty Crates and opens packing beside an
eligible loose bottle type. The stock figure is **crates on record**, not
a verified count of bare crates. The owner enters the number physically
bare and free, then the number of sets they actually packed. The app
subtracts those exact crate shells and bottles and adds the complete
sets to supplier exchange stock. It doesn't record a customer return,
change what anyone owes, or use the checkout reserve.

A failed or lost reply keeps the same pending save on the device, scoped
to the signed-in owner and depot. Check packing save recovers the original
receipt, or the owner can retry the exact save. No reply or a missing
receipt does not authorize inventing a new save.

## Candidate order and release boundaries

- Review against the exact typed-stock revision and checkout reserve in
  #398. The checkout reserve remains independent. Don't install checkout
  stock changes or these candidates without their own reviewed rollout.
- `candidate-assemble-empty-sets.sql` adds the atomic private writer and
  receipt to the supplier-pool inventory. Its function-definition pin
  deliberately rejects a different pool version.
- `candidate-owner-empty-set-assembly.sql` adds owner-only review, options,
  save, and recovery. Installation enables no depots and grants no direct
  access to private data. A missing or disabled candidate gives no
  packing option on Empty Crates.
- `verify-owner-empty-set-assembly.sql` is a disposable fixture. It assumes
  the two-depot checkout fixtures and gated stock-count candidates are
  already installed; never run it against a live depot.

## Evidence and remaining checks

Local checks exercised the actual atomic writer, checkout reclassification,
supplier purchase, receipt rollback, and the authenticated SQL role. A
390px browser rehearsal exercises the actual Next.js flow and SQL with
disposable data; its GoTrue and PostgREST HTTP transport are fixtures.
Before requesting release, repeat the two-owner flow on disposable Supabase
with actual sign-in and PostgREST, including revision round-trip, stock
changes between review and save, and recovery after the reply is lost.
