# DepotFlow

A phone-first app for drinks wholesalers and distributors. Record crate and bottle sales, receive purchases, and check what’s in stock. Money owed, crates owed, bottles owed and refundable deposits are tracked separately.

[Open DepotFlow](https://depotflow-bice.vercel.app). Depot records require sign-in; public self-service onboarding isn’t announced here.

Two workflows you can inspect in the code:

- [Record empties sent with a purchase](https://github.com/NicoCipher/DepotFlow/pull/396).
- [Show split drink payments without mixing in deposits or past balances](https://github.com/NicoCipher/DepotFlow/pull/400).

## Tech Stack

- Next.js
- React
- TypeScript
- Tailwind CSS
- Supabase
- PostgreSQL
- Vercel

## Engineering Approach

DepotFlow is intentionally built as a focused operational tool rather than a
general-purpose ERP.

Business-critical operations are enforced at both the application and database
layers, including owner authorization, protected writes, and stock constraints.

## Development

```bash
npm install
npm run dev

