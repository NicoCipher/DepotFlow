# ₦5 checkout increment: staged only

Round each new complete drink line up to ₦5 when needed, then add the lines.
An exact multiple of ₦5 stays unchanged; for example ₦101 → ₦105, ₦105 →
₦105 and ₦106 → ₦110. Do not round the bottle unit rate, the basket a second
time, earlier sales, procurement costs, refundable deposits, change, payments
or older balances.

The new price contract is `exact-naira5-per-line-v5`. The existing v3 and v4
contracts remain recognized for historical receipts and matching pending-sale
recovery. A paused draft with old reviewed pricing must refresh before saving
under a different active version, rather than silently adjusting tender.

Stage the additive SQL independently; it does not enable v5. Before enabling
the scoped version, verify hosted schema matches the reviewed writer and run
signed mobile save/recovery for named and walk-in sales, split tenders,
optional deposits and enabled separate-crate paths. Reconcile receipt items,
total, stock movements, deposit and tender evidence. No production activation
is implied by test results or deployment of the compatible app.
