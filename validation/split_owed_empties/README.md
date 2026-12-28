# Split payments and explicit empties owed

This isolated candidate fixes the checkout path where an eligible owner explicitly
leaves this sale's missing empties owed and pays for drinks with multiple methods.
The existing split writer validates and stores the separate tender amounts. The
existing empties writer context records only this sale's shortage, with no deposit
or previous-balance payment. The capability is false on an older database or
when the existing authorized checkout is unavailable.

The UI does not lift the block for a one-off deposit or for a payment toward an
older balance. A loaded draft with the old single bare-crate/change choice keeps
its existing writer and recovery path. Outgoing bare-crate review can now
validate an exact set, but the set is not exposed as a save control until its
stock, customer obligation and receipt write can commit atomically. Do not
represent bare crates as whole crates of drinks or introduce artificial change.

## Verification

- The app tests reproduce the preexisting restriction and exercise the enabled
  prepared payment without clearing the tender split or adding a deposit.
- The disposable SQL rehearsal runs the checked-in split wrapper over a
  synthetic shared-writer contract. It exercises exact retry, altered retry,
  mismatched amounts, no shortage, outsider, anonymous and disabled access.
- Release still requires the exact installed-writer shape in a disposable
  database and a signed checkout/browser save-and-recovery run. Do not copy
  real sale, stock or account data into fixtures. No merge or database install
  is approved by this candidate.
