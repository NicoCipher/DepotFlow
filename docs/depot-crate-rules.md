# Crate reference, depot stock and exchange rules

The original shop's **Crates → edit crate → accepted replacements** flow calls
`set_crate_swap_rules`. It records two exact crate IDs: the crate expected and
the crate received in its place. Returning the exact crate requires no swap
row. Its separate **Empties Rules** page manages deposits. Do not infer that
either experience or the old shop's records were copied to invited depots.

This migration stages the same directional exchange rule for each business,
using the existing `crate_swap_rules` table and its two same-depot foreign
keys. The owner can change their own rule only while the edit gate is enabled
and multi-depot sales are paused. Nothing is seeded. This is a database
foundation, not a settings screen or an authorization to release sales.
Do not turn on the edit gate on a hosted database without a separate review.

## Where the settings belong

- DepotFlow-maintained crate catalogue: verified brewery, precise pocket count,
  identifying markings and a verified photo if available. The exact drink
  catalogue variant links to that reference so the owner does not have to
  create a crate. The shared catalogue and that linkage are separate work.
- Depot Home → Stock → Empty Crates → **Accepted replacements**: read or edit
  that depot's rules. Show a plain-language pair: **Expected: Goldberg,
  12 pockets. Can bring: Star Radler, 20 pockets.** A reverse rule must be
  explicitly approved. A different pocket count does not change the outgoing
  drink's pack size or incoming crate identity.
- Keep bottle credits, bare-crate versus complete empties, deposits, stock and
  old obligations separate. Do not interpret crate acceptance as permission to
  swap bottle quantities or copy one depot's policies into another. No live
  policy should be seeded until the exact crate identities and those conditions
  are confirmed.
