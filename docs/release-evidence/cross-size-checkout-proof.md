# Cross-size crate returns

This port contains offline domain logic and synthetic tests. The active checkout, receipt UI, sale drafts, payment writer and stock ledger have no dependency on it. No rollout is authorized.

A verified full 20-pocket set may settle one 12-pocket sale line only when the published direction allows it. Physical stock must still receive the crate and all 20 actual bottles. The reverse exchange needs separate permission. Loose bottles, unverified substitutions and incomplete sets earn no cross-size credit. A second line keeps its ordinary shortage and deposit treatment.

## Reproduce the offline checks

Run from the repository root with Node 22 or later.

```sh
node --experimental-strip-types --test src/domain/cross-size-return-sets.test.ts src/domain/complete-return-checkout-bridge.test.ts src/domain/complete-return-receipt.test.ts
```

## Archived disposable fixtures

The historical source remains available at fixed revisions. These checks used earlier sale writers. They cannot certify the current writer.

| Source | What it covered | Evidence |
| --- | --- | --- |
| [#266 planner and isolated database fixtures](https://github.com/NicoCipher/DepotFlow/tree/95babd8729dbe7189fbfddf5530a8e14788f5577/docs/release-evidence) | Explicit return direction, physical bottle identity and credit | [Complete returns](https://github.com/NicoCipher/DepotFlow/actions/runs/47782382081) |
| [#267 signed browser fixture](https://github.com/NicoCipher/DepotFlow/blob/f94e4fb21945dae02d240ac19cf57ec8abe845ba/scripts/test-combined-original-checkout-ci.mjs) | Separate swap and ordinary returns, deposit, tender allocation and interrupted checkout | [Combined rehearsal](https://github.com/NicoCipher/DepotFlow/actions/runs/52376107781) |
| [#267 disposable writer fixture](https://github.com/NicoCipher/DepotFlow/tree/f94e4fb21945dae02d240ac19cf57ec8abe845ba/docs/release-evidence) | Earlier paused checkout package | [Paused rehearsal](https://github.com/NicoCipher/DepotFlow/actions/runs/52376107852) and [failed inventory comparison](https://github.com/NicoCipher/DepotFlow/actions/runs/52376107785) |

The earlier stacked branch predates the stock-delivery migration. Its inventory comparison against main correctly stopped. Preserve the current migration tree and all existing release checks.

## Still required before connecting a writer

Use a disposable current database to verify membership, selected depot, current policy, bottle identity and remaining stock inside the same transaction as the sale. Require one immutable receipt and one physical posting across retries. Reject changed payloads, duplicate returns and foreign owners. Replay current rounding, deposits, shortages, tender allocation, interrupted saves and unrelated paused sales before proposing a separate release.
