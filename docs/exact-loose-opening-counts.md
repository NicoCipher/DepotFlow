# Exact loose bottles in a depot’s opening count

Count full crates and loose bottles exactly as observed. For a 12-pack,
0 crates + 13 loose bottles is a different observation from 1 crate + 1
loose bottle, even though each totals 13. The saved confirmation shows the
split. Blank is uncounted and explicit zero is a valid count.

Only the first-opening owner workflow can use this input. The existing stock
writer validates the current pack, caps total bottles, records both quantities
in the existing audit and keeps its per-request and per-stock locks. The
ordinary count RPC, the original shop, receiving, empties, prices, checkout,
and sales gates are unchanged. Same-request retries must match the split.

An app deployed before the migration will report the old backend limitation
rather than converting an observation or claiming it was saved. Test both
code and migration against a disposable hosted-schema reconstruction, including
no checkout recovery or legacy cutover. This is not authorization to migrate
production or enable operations. The change is independent of the shared
crate reference; coordinate the two branches' rehearsal inventory if both
proceed.
