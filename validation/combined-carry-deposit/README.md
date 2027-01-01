# Combined carry crate and refundable deposit

This candidate is not a production migration. The existing checkout remains unchanged on old databases: the app uses the combined flow only when the computed owner capability is present. No owner configuration or new pricing fields are required.

The scope is a named customer's ordinary single-method sale with loose drinks and a separately selected physical carry crate, using Standard or one Custom deposit amount and per-piece refunds. Full-set refund combinations, split drinks payments, earlier debt payments and extra incoming returns combined with this flow are not enabled.

The SQL candidate reuses the current sale, stock, obligation, deposit, exact-return and refund-payout tables. Its fixture-only pins must be checked against the actual production definitions before a separate approved migration. New public entrypoints are deliberately ungranted in these files; the existing public owner views are not changed here. The signed disposable test enables the new scoped functions only on loopback and uses their staged owner views. The existing receipt token publishes only display labels/counts, no component IDs.

Local proof: actual current-order disposable PostgreSQL writer replay for fixed ₦6,500 and odd custom ₦7,001, both piece return orders, optional named customer, stale stock rollback, same-request retry and changed request refusal, exact owner refund payout, public receipt, paused recovery after customer terms change, and legacy deposit view parity. The independently prepared signed phone test is called from the existing original-checkout rehearsal; it must pass before release.
