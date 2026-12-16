# Per-line sale pricing: staged release, not production approval

For a new eligible checkout, calculate each drink line using exact rates for
all units on that line, round up once to the next multiple of ₦10, then sum the
charged lines without a second adjustment. An exact multiple of ₦10 is
unchanged. For example, two distinct ₦101 lines cost ₦110 each, totaling ₦220;
two ₦101 units on the same line cost ₦210. A wholesale crate of ₦10300 plus
two bottles at ₦10300 / 12 charges ₦12020. Do not round individual bottles,
standalone prices, refundable deposits, payments on previous balances, or
existing sales.

`exact-naira10-per-line-v4` and `exact-naira10-up-v3` have different quote
contracts. The stage script is additive and defaults the existing scoped
gate to v3; a stale version is rejected before writes. Persist the charged
line totals, with no basket rounding adjustment. Continue to validate
historical v3 evidence on owner and public receipts without rewriting
historical amounts.

## Before any production rollout

1. Verify v4 on disposable checkout, including both price displays, review,
   sale, receipt, PNG, stock, split tender and separate refundable deposit.
   Preserve v3 receipt verification and test v3 request replay.
2. Stage the version-compatible database code while the scoped version is
   still v3. Verify the current writer baseline, lock timings, permissions,
   and that histories and live v3 behavior still match.
3. Test the app's v3 fallback and v4 selection in the disposable flow.
   Then deploy the dual-version app while the production gate stays v3.
   Verify the production alias reached the approved build before the
   scoped switch, and do not switch a depot other than the pilot.
4. If rollback is needed, restore the compatible checkout and scoped version.
   Continue to read both receipt versions; never rewrite v4 sale evidence.

No production stage or activation is authorized by running the disposable test.
