<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->


# DepotFlow

## Purpose

Build a simple, mobile-first sales, purchases and stock app for Nigerian drinks depots.

Use one shared app, screens and business rules for single- and multi-depot setups. Walnik is a pilot, not a separate product. Each depot manages its prices, stock and customers. DepotFlow owns the drink catalogue, exact variants, pack sizes and empty-container rules.

This is not an ERP, accounting package, warehouse management system, or generic POS.

The software must adapt to how the shop already works.

## Primary design rule

Complex business rules may exist underneath.

The user interface must remain extremely simple.

When choosing between:

* technically elegant but harder to understand
* slightly less abstract but obvious to the shop owner

prefer the obvious solution.

Normal actions should be fast.

Exceptions may require additional steps.

## User

Design for authenticated depot owners first. Enforce owner access and depot isolation on the server. Do not enable staff or manager roles without explicit approval.

Customers are records within a depot's authorized scope, not users with accounts or logins.

## Language

Use ordinary shop language.

Prefer:

* Stock
* Record Sale
* Customer
* Money Owed
* Crates Owed
* Bottles Owed
* Still Owing
* Paid
* Record Purchase
* Empty Crates
* Empty Bottles

Avoid unnecessary accounting or technical terms such as:

* inventory
* accounts receivable
* ledger
* debit
* credit
* journal
* SKU
* transaction
* purchase order

## UX principles

This app will primarily be used on a phone.

Requirements:

* mobile first
* large touch targets
* very little typing
* plain English
* familiar icons with clear labels where the action could be misunderstood
* important counts and actions visible at a glance
* strong visual hierarchy
* product image + short product name
* one screen should generally have one main job
* important actions reachable with one hand
* no dense tables on mobile
* no unnecessary confirmation dialogs
* preserve the user's work when navigating backward or leaving an unfinished sale or purchase
* before a sale is saved, its contents must remain editable

The owner should rarely need instructions to understand a screen.

## Core V1 areas

1. Home
2. Record Sale
3. Customers
4. Stock
5. Products

Do not expand V1 without a concrete business reason.

## Record Sale

Target normal flow:

Choose customer
→ Add drinks
→ Continue adding different drinks
→ Check empties
→ Enter payment
→ Review
→ Save sale

A customer usually buys several different products in one sale.

After adding one product, return immediately to the products screen so another can be added.

Do not force the user to complete the sale after one product.

## Products

Every exact sellable drink/size is a separate product.

Examples:

* Guinness Big
* Guinness Small
* Trophy Big
* Smirnoff Big
* Smirnoff Small

Do not automatically expose variants the business does not sell.

Each product may have:

* name
* size
* image
* bottles per crate
* full crate price
* retail bottle price
* stock quantity
* whether bottles are returnable

Prices use Nigerian naira.

Keep purchase cost separate from selling price. Record the actual cost per crate or pack for each purchase line; do not overwrite historical purchase costs when prices change.

## Quantity model

The shop sells flexible quantities.

Examples:

* 1 crate
* 1½ crates
* 1¾ crates
* 2 crates + 5 bottles
* 9 bottles
* 13 crates

Do not model quantity as only a small fixed list of preset buttons.

The UI may offer common shortcuts but must also make arbitrary quantities easy.

Use bottles as the smallest internal stock unit where useful.

Example:

If a product has 12 bottles per crate:

1½ crates = 18 bottles

1¾ crates = 21 bottles = 1 crate + 9 bottles

Display quantities naturally to the user rather than forcing everything to be shown as bottles.

## Stock rules

A sale must never create negative stock.

Out-of-stock products should:

* remain visible
* clearly show "Out of stock"
* not be selectable for adding to the order

When stock is limited:

* show the available quantity naturally
* prevent selecting more than available
* disable increment controls at the maximum
* reject typed quantities above available stock

Use simple wording such as:

"That is all that is in stock."

Stock validation must also happen server-side/database-side, not only in the UI.

## Editing an order

Until Save Sale:

* items may be added
* quantities may be changed
* items may be removed

Customer changes of mind are normal.

Never require restarting a sale because an item changes.

## Empties

Track drink stock, empty crates and bottles physically on hand, held or unallocated returns, and crates and bottles customers owe separately. Held returns are not available stock. Do not silently apply a new return to older obligations.

### Crate rule

A sale of 2½ crates normally sends out 2 full crates. If an additional packing crate actually leaves with partial crates or loose bottles, record its type and count even if no deposit is collected. Never infer a packing crate solely from bottle quantity.

### Bottle rule

Returnable bottles may create bottle obligations for:

* full crates
* half crates
* quarter crates
* loose bottles

Example:

If a 12-bottle product is sold as half a crate, 6 returnable bottles went out.

## Normal empties flow

Do not ask detailed crate/bottle questions on every normal sale.

Prefer:

"Did they bring all the empties?"

* Yes, all: continue without asking again.
* No, none: record no returns; do not open an edit panel.
* Something different: open the detail controls for the actual return.

Only ask for crate details when needed, including when a packing crate actually leaves.

## Empty presentation

The owner naturally thinks about empties using brewery families such as:

* NB
* Guinness
* IB (International Breweries)

Use those simple labels in owner-facing screens.

Internally, exact empty types may still be stored when required.

Presentation family and compatibility rules are not necessarily the same concept.

## Compatibility

Some empty crates can substitute for others.

Some bottle types can substitute for others.

Crate compatibility and bottle compatibility are independent.

Do not assume one from the other.

Compatibility should normally be invisible to the user.

Compatible returns should be accepted silently.

Only surface an exception when something does not match.

Use confirmed brewery rules for complete sets and exact physical types for loose bottles, incomplete sets and bare crates. Do not infer compatibility from pocket count or brewery alone. Unconfirmed pack sizes or compatibility rules must not be guessed or configured separately by depots.

## Customers

Minimum customer information:

* name
* phone number

Search must work by name or phone number.

Customer detail should make this immediately understandable:

Money owed: ₦X
Crates owed: X
Bottles owed: X
Deposit: ₦X

Keep these values separate.

Show recent activity/history underneath.

## Money

A customer may:

* pay in full
* pay partly
* owe money

If total is ₦86,500 and payment is ₦70,000:

Still owing = ₦16,500

Calculate this automatically.

Separate drink payments, deposits and older-balance payments in records and receipts. For wholesale loose bottles, use crate price ÷ pack size without rounding the unit rate first. Round each complete sale line up to the next ₦10 only when needed; exact multiples stay unchanged. Sum the rounded lines without rounding the total again. Do not apply this rule to deposits or older balances. Tickets show whole naira without commas or decimals.

## Data integrity

Never trust only client-side calculations for:

* stock availability
* sale totals
* debts
* stock deduction

Important writes should be atomic where practical.

Saving a sale should not leave half-updated:

* sales
* sale items
* stock
* customer debt
* empty obligations

Design schema and transactions accordingly. After a lost save response, check for the original receipt before retrying. Retrying the same save must not duplicate a receipt, payment, stock movement or obligation.

## Offline direction

The app should eventually tolerate unreliable connectivity.

Do not implement a complicated offline-sync architecture until the online sale flow is stable.

Keep architecture compatible with later:

* PWA installation
* IndexedDB local queue
* background/retry synchronization

Do not introduce this complexity prematurely.

## Engineering principles

* TypeScript strict
* keep dependencies minimal
* avoid premature abstractions
* avoid microservices
* avoid Redux unless demonstrated necessary
* no GraphQL unless demonstrated necessary
* no separate backend unless demonstrated necessary
* prefer server-side validation for business invariants
* isolate business calculations into pure tested functions
* use database constraints where appropriate
* favor readable code over clever code

## UI implementation

Tailwind CSS is acceptable.

Build reusable primitives where repetition is real, but do not create a giant design system prematurely.

Use semantic component names.

Examples:

* ProductCard
* QuantityPicker
* SaleItem
* MoneyInput
* EmptyReturnCheck
* CustomerSearch

Do not create abstractions such as GenericEntityCard without a concrete reason.

## Testing priorities

Prioritize business-rule tests over visual snapshot tests.

Test especially:

* quantity conversion
* fractional crate calculations
* stock limits
* out-of-stock prevention
* editing sale quantities
* deleting sale items
* totals
* partial payment
* money owed
* crate obligations
* bottle obligations
* signed-in phone-sized workflows, including back navigation, drafts and interrupted saves
* single- and multi-depot route parity, and isolation with two independent depot owners when relevant
* the combined checkout or purchase path when changes touch the same flow; separate green PRs are not proof they work together

Use disposable data to test stock, money and interrupted saves. Do not use live transactions as test fixtures.

## Working method for Codex

Before implementing a task:

1. Inspect existing relevant files.
2. Understand the current implementation.
3. Make the smallest coherent change.
4. Do not rewrite unrelated code.
5. Run relevant tests/lint/typecheck.
6. Fix failures caused by the change.
7. Summarize only:

   * what changed
   * validation performed
   * remaining blocker, if any

Do not produce long explanations unless requested.

Distinguish what was tested, what is live and what still needs approval. Do not change production data, enable broad access or release outside the approved scope.

Do not repeatedly restate this AGENTS.md in responses.

## Scope control

If a requested implementation exposes an unresolved business rule:

* do not guess silently
* isolate/configure the uncertainty where practical
* continue everything that does not depend on it

Never invent major product features simply because they are common in other POS systems.

The shop's real workflow is authoritative.
