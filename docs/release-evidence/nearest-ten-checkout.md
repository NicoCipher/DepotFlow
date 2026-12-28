# Round-up-to-₦10 checkout candidate

Use the existing shared checkout. `exact-naira10-up-v3` quotes from the scoped
catalogue and the writer recomputes locked prices. Unversioned sales retain
their old rules. Never reinterpret a saved sale or mutate posted prices.

For new sale pricing, keep exact wholesale rates until the full merchandise
basket is known. Round the exact basket up once to a multiple of ₦10. Keep exact multiples unchanged.
Receipt line amounts sum to the item subtotal in kobo. A single nonnegative
rounding adjustment reconciles subtotal to the charged sale total; hide it
when zero. Split tenders allocate against that charge. Previous balances,
refundable deposits and their payments remain separate and are not rounded
in isolation.

Example: 13 bottles at ₦10,300 per 12 have an item subtotal of ₦11,158.33.
Rounding is +₦1.67, sale total ₦11,160, transfer ₦10,000, due ₦1,160.
A second request with the same idempotency key and payload must return the
same sale without double counting stock, empties or debt.

Release is blocked until checkout review and save, both account types, owner
and public receipts, the share image, Records, parked sales, and split
payments/deposits pass end-to-end together. Receipt verification must check
a trusted, explicitly versioned adjustment; do not broadly allow mismatches
or infer rounding from an untrusted receipt. Use only disposable fixtures.
