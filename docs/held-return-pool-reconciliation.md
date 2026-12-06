# Keep complete brewery returns separate from exact return stock

A pooled opening return is an observation of **complete physical sets** for a
brewery, not an inventory line for any one crate, pack size, bottle or
customer. For example, "4 complete NB sets, 3 bare NB12 crates, 7 loose
Goldberg bottles" says nothing about the four sets' pack sizes or bottle
composition. Keep all three observations. It neither adds four NB12 crates
nor moves the bare crates or loose bottles into a complete-set count.

## The test-only bridge

The SQL under `supabase/tests/business-browser/held_return_pool_reconciliation.sql`
runs **only** in an explicitly opted-in disposable database. No loader in the
release migration directory, no live permissions, no sales enablement,
no checkout calls.

- Owner reads the stored opening observation. An absent brewery is uncounted
  (`null`); an explicit empty section is counted zero.
- Keep the pooled total as-is. If exact inventory is needed, classify only
  a physically checked, distinctly marked lot. A lot contains one verified
  crate and the exact actual bottle IDs and quantities *per set*. Multiple
  similarly composed complete sets can share a lot. One verified bottle
  fit group and an exact pocket count are mandatory. The bottle mix
  group is not itself an identity. Partial, mismatched or unverified
  compositions stay unclassified. Typed loose or bare totals are preserved
  without being consumed by this step.
- Serialize on the existing owner/depot lock and assortment lock; check the
  source revision before consuming any portion of a pool. Save a stable
  same-owner replay receipt. Reject a second request using the same physical
  lot marker, or a claim exceeding the source pool even under a new ID.
- A later source correction preserves old evidence but blocks new
  classifications until the original paper lot records are reconciled with
  the new count. This fail-closed prototype has no destructive correction
  action. Physical tagging is an operator control, not proof that the
  same crates were not physically relabelled.
- Classifications are evidence, not operational stock and not credits.
  The existing sales writer cannot allocate a not-yet-identified crate or
  bottle to an exact obligation. Before considering a live release, decide
  whether to retain a separate operational aggregate for complete sets or
  reconcile exact inventory only when needed. Test actual returns,
  no double consumption, stale and concurrent requests, deposits,
  checkout response recovery, activation, tenant isolation and Android
  acceptance separately. No existing setup quantity needs re-entry.

## Verification

Apply the rehearsal SQL and `supabase/tests/business-browser/verify_held_return_pool_reconciliation.sql`
after the actual repository migrations in a disposable PostgreSQL or PGlite
database. The test rolls back its fixture. It checks uncounted vs zero,
exact mixed contents, same-crate wrong fit, cross-brewery or partial rejection,
idempotency, duplicate marked lot, overclaim, source correction,
wrong owner, and absence of operational writes or direct grants.
