# Optional retail rate for loose bottles with wholesale crates

One physical drink entry can contain whole crates at wholesale and loose bottles at their retail rate. Wholesale remains the default; the seller can switch the loose-bottle price for this sale only. Stock, empties and the original receipt continue to use one physical line. Rates are locked and frozen on that receipt, including on retries. Existing ordinary checkout behavior is unchanged.

The app exposes the option only when the existing v5 checkout is available and the matching candidate database function is installed. The candidate SQL lives in release evidence, not in automatic migrations. This change does not itself install the candidate or change a live depot.

The signed phone test uses the existing disposable Supabase rehearsal (same workflow), at its separately verified fixed writer fingerprint after combined and mixed debt setup. It checks the actual quantity control, selection, edit and pause/reload, equal-total changed rates, lost response, stock and one receipt, owner view, anonymous token view, and PNG. Existing output artifacts include the phone screenshots.

The three additional native SQL cases run locally using the in-process disposable replay derived from the existing signed checkout fixture, not against a hosted database or automatically as an extra CI job. Run from the repository with its established PGlite development dependencies:
```sh
node scripts/verify-loose-retail-pricing-local.mjs
```
They cover ordinary marked pricing, mixed prior debt and custom deposit, and ordinary carry crate plus deposit. No external database connection string is accepted.

Extra earlier empties and the legacy issued-crate cash-change checkout are not yet combined with this optional pricing choice. The interface explains that before payment review; standard alternatives and existing single-mode checkout are unchanged.
