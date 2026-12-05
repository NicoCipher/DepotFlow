# DepotFlow shared crate reference

DepotFlow publishes one version of crate references; invited depots inherit it
by exact drink catalogue ID. No owner can edit the central data, and this
change exposes no administration screen. It is independent of draft #204,
which proposed different rules editable per depot.

Pack shapes, compatible empty bottles and complete-set exchange are different
facts. A two-way Guinness 24/12 exchange does not mean the bottles mix. Local
stock, per-depot sale prices and deposit rates are not in this shared data.

| Family | Recorded reference |
| --- | --- |
| NB | Regular 12-pocket (Goldberg, 33 and Life mix; Star does not mix with them), Radler 20-pocket, Gulder distinct (exact pockets unverified). Store known complete-set exchanges with explicit direction. |
| International Breweries | Trophy/Castle Lite/Trophy Stout share a compatible 12-pocket set. A complete Flying Fish 20-pocket set trades both ways with the Trophy set; bottle mixes do not cross sets. |
| Guinness | Malta, Small Stout and Small Smirnoff Ice mix in 24-pocket only. The 12-pocket set includes the separate Big Stout, Big Orijin and Big Smirnoff Ice bottle identities. Complete 24/12 sets trade both ways. No unconfirmed big-bottle mix. |

Ready for guided pricing: exact regular Goldberg, and only that verified
mapping. The setup operation obtains 12 bottles and the crate identity from
the database, creates or reuses a depot-linked physical crate atomically, and
uses the existing owner-gated assortment writer. It saves no stock or sales.
Other selected drinks remain visible but pending. Existing depots with manually
configured crates retain their separate setup path for compatibility; a matching
pocket count is not permission to automatically adopt or overwrite old rows.

A future release adds a new version instead of editing prior versions. Product
setup records the version used; existing crate and product IDs, recorded sales,
inventory, and debts are not rewritten. A change that would reinterpret
existing physical packaging needs its own reconciliation. No fake photos,
blanket 12/20/24-pocket guesses, or unconfirmed Legend/Turbo mappings are seeded.
Pack and exchange data come from the product owner; it is not a claim about
each depot’s current stock or official manufacturer returns.

The internal complete-set check rejects a bare/short or wrong-bottle return.
It does not run checkout or settle obligations. The existing checkout and legacy
rules are unchanged. A future operational rollout needs a distinct review for
actual received identities, shortfall/held bottles, partial returns, deposits,
and the effect of switching policy versions while transactions are in flight.
No sales gate is changed. The hosted checkout recovery migration and legacy
cutover are separate release decisions; do not bulk push migrations to deploy this.
