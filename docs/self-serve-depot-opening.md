# Self-serve depot opening

The acceptance test is a newly invited depot owner reaching their first authorized sale on a phone without a support chat, release flag edit, SQL console or per-depot code change. Walnik is a pilot, not the template for inserting another depot’s ID into a gate.

| Owner action | Server result | If not ready |
|---|---|---|
| Accept invite and confirm depot details | Owner can continue setup for their own depot only | Explain what to fix in the app |
| Select drinks and save counts, returns and prices | Store drafts against the selected depot | Keep incomplete work; don't treat blank as zero |
| Review crate matches only when uncertain | A published exact match links automatically when the same catalogue item and pack size were already counted | Keep unverified or differently sized drinks saved but pending; do not guess compatibility |
| Review and post starting stock | Atomically post the agreed quantities once and return a safe-to-reopen receipt | Explain the exact blocker; never silently omit positive stock |
| Review and open sales | Server checks the posted inventory, remaining returns and checkout prerequisites; activates this depot only | Keep sales off and direct the owner to the blocking step |

The crate confirmation in this draft accepts only exact published mappings, preserves quantities, and creates no operational stock. Its SQL lives outside the automatic migration chain and is applied only by disposable CI. Before rollout, verify catalogue evidence, test the exact candidate against the production-shaped schema, and review the release separately. Catalogue exceptions need a durable in-app catalogue/review route; no owner should need to invent a mapping or message Sage. A shared physical crate must not imply shared loose bottles.

Remaining release work: replace singleton onboarding eligibility with explicit per-depot eligibility assigned by the normal invite/provisioning path; implement stock posting and depot-scoped activation as separate audited steps. Do not flip shared sales or activation gates to make a button work. Test with at least two freshly provisioned depots and their respective owners, including a second tab, retry after a lost response, mismatched packaging and an interrupted checkout. Passing isolated checks does not establish production readiness.

## Invite and stock candidate

The separate invite candidate recognizes an existing successfully provisioned invitation, together with active owner membership and setup status. It does not turn on public signup or give an owner permission to invite someone else. It leaves the prior explicitly scoped pilot path intact. The disposable test uses the approval, Auth guard, and provisioning functions for two invitations without setting the singleton drink setup gate.

The owner’s stock action rechecks the entire review and its token, posts supported verified crates atomically, and resumes from the saved receipt on reload. It deliberately rejects pending, loose-only, and unsupported pack lines rather than dropping them. The verified count and any saved cost are preserved through the existing stock and cost writers. The receipt preserves grouped empty-return quantities separately from the operational ledger. The draft has a visible sales hold, not an activation shortcut. It needs a supported carton/PET path and an owner-facing way to resolve empty-return inventory and open sales per depot after checkout is cleared. No candidate SQL is in the production migration directory.

## Automatic crate matching

Publishers explicitly mark a mapping as the exact variant for the existing catalogue ID. A same-size legacy count with no previous crate identity can then be linked centrally without an owner click. The audit records the prior pack basis and effective quantities, including corrections; it does not attribute an action to the owner. Unselected drinks, different pack sizes, and catalogue entries without that exact-variant designation are not silently linked. New counts already using the published mapping need no migration. A busy stock/count transaction causes the publication to fail atomically rather than posting from a half-updated reference. This candidate is not in the production migration chain and never posts inventory or changes sales.

### Checked-zero opening stock

The owner reviews only the verified drinks currently on hand. Explicit zeros are retained as setup drafts and listed in the receipt, not posted as fake products. A missing count or an unverified positive count blocks the whole review, and a stale review cannot silently skip a newly positive drink. The same transaction preserves each reviewed purchase cost using the existing authenticated owner cost writer and a one-line private transaction scope; the general buying-cost gate remains off. No sales or return balances are opened. The owner must reconcile movements since counting before submitting the reviewed quantities.

### Empty returns after filled-drink posting

Use the frozen saved returns observation. The owner sees one review on Stock, with verified extras routed to the existing audited empty-stock writer. Whole grouped returns stay as brewery lots and unlinked extras stay under their exact saved keys in a protected reserve; nothing in either reserve is converted into crate/bottle stock, deposits, a customer settlement or checkout credit. A stale observation, ambiguous ledger key, or prior external opening is not silently overwritten. Failed writes roll back the entire handoff. This is not the sales release: checkout still needs a depot-specific release and explicitly verified treatment of the remaining reserve.
