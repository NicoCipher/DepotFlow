# Local native checkout concurrency rehearsal

This is a test of the fixture-only extra-empty composer, not a production
endpoint or an installation step. Use a disposable checkout on Linux, with
Node 24 and the repository's existing PGlite test dependencies. Install the
optional runner locally without adding it to the product or lockfile:

```sh
npm install --no-save --package-lock=false embedded-postgres@17.12.0-beta.19
DEPOTFLOW_VERIFY_EMPTY_INTAKE=1 \
DEPOTFLOW_VERIFY_BREWERY_SURPLUS=1 \
DEPOTFLOW_VERIFY_EMPTY_AGREEMENT=1 \
DEPOTFLOW_VERIFY_EXTRA_EMPTY_RACE=1 node scripts/check-paused-package.mjs
```

The runner constructs a fresh temporary PostgreSQL on loopback, accepts no
database URL, and deletes its test directory on exit. The optional mode is
rejected in GitHub Actions; it cannot publish a release artifact. The
default PGlite path and its package remain independent.

Three connections prove that an independently observed lock actually
blocks the second transaction rather than relying on a sleep:

| Race | First checkout commits | First checkout rolls back |
| --- | --- | --- |
| Pause versus checkout | Pause waits; one sale and both receipt dispositions survive; saved-sale check is read-only. | Pause waits and no sale, stock deduction, prior credit or receipt escapes. |
| Same request twice | Exact same sale ID is returned; one stock decrement and one held disposition. | The waiting request records once with a new sale ID. |
| Different requests credit the same previously owed crate | The loser must re-review; no second sale, receipt, deduction or frozen input is left behind. | The waiting request records once and consumes the older credit once. |

All actors, quantities and records are synthetic. Run signed-in entry-point
tests separately before release; this rehearsal does not cover live schema,
rollout settings, or how held returns are presented to the user.
