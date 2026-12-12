# Packing crates on loose drink sales (not live)

A wholesale or retail loose-bottle line can leave the depot inside a reusable physical crate. A buyer taking six each of 33, Goldberg and Trophy may take one physical crate. Do not pretend a whole crate of any one drink was sold. Whole-crate shipment and bottle pricing stay unchanged.

## Current gap

`cratesTakenFor` limits per-drink outgoing crates to whole crates; the depot SQL enforces the same limit independently. The stock trigger currently permits receipts of empty crates linked to sales, not an unproven packing withdrawal. Removing either ceiling or treating a crate loan as a whole drink sale would bypass the business rule and would not safely debit exact on-hand stock.

## Acceptance contract for the eventual checkout writer

- Add one sale-level optional “Packing crates taken” control by the returns decision; default none. Pick the exact physical crate(s) that actually went out. Do not convert 18 bottles to a crate automatically. Some bottles can leave unpacked. Never use any generic full-return brewery pool as a bare crate; it includes complete sets.
- Revalidate exact crate identity and current on-hand stock with the same authenticated depot scope and request ID as the sale. Persist a typed withdrawal separate from drink quantity; stock debit, positive customer crate obligation and immutable receipt link must commit or roll back with the sale. Use the established scoped customer-return path to clear that exact obligation later, without counting the same inbound crate twice.
- Existing customer terms decide whether a separately itemized refundable **crate-only** deposit is mandatory. A recorded packing crate does not imply a deposit was collected and never silently creates drink debt or a crate-and-bottles deposit. Keep existing independent bottle obligations unchanged. Retain the current anonymous walk-in restriction until there is an authorized returnable-holder path; if a crate or deposit needs tracking, identify or add the customer without leaving the sale.
- Persist/recover same request and quote, reject stale stock or rate without posting anything; verify different packing counts cannot replay an old receipt. No balance or stock backfill. Record which exact crate left and the optional deposit separately in Records and receipt. Add exact-schema and Android fixtures for no deposit, required crate-only deposit, later return, two-depot isolation, insufficient stock and lost-response retry.

This draft adds only the pure input/availability planning contract and initial deterministic tests. It does not wire a UI, permit a stock write, or implement a database migration.
