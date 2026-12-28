# Shared purchase packaging contract

DepotFlow owns catalogue product identity, the published pack and units, and
returnability and compatibility rules. The purchase screen must not ask a depot
to invent a crate type. A depot only records the business date, the quantity
received, the actual cost and the empties it physically sent.

A pack count is not a physical returnable-crate identity. The existing opening
catalogue publishes counts but the first-purchase writer only accepts a small
list of linked crate identities and one explicit bootstrap. It also hardcodes
returnable bottles. Do not remove its allowlist or interpret a null crate code
as reusable packaging.

The outstanding cases have three distinct boundaries:

- Verified carton/PET count: reuse the central carton/pack on the purchase
  screen and preserve that identity on the receipt. Add sealed units without
  an empty-crate movement, customer empties credit, or fictional crate type.
- Verified count for a returnable drink: publish its canonical physical crate
  identity centrally; derive or resolve the depot's stock row from that
  identity. Sharing a pocket count does not make two crates interchangeable.
- Unverified count or contradictory packaging: show the drink without a write
  action until DepotFlow curates the source. Do not prompt each owner to fix it.

Before enabling additional packs, run the same end-to-end fixture in two depots
with different on-hand counts. Assert exact physical movements, unchanged
historical receipts, unrelated inventories untouched, skipped sales activation,
safe retry, and concurrent first-purchase uniqueness. Seed no actual stock as
part of making a catalogue entry purchasable.
