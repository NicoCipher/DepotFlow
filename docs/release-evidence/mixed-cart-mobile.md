# Mixed cart mobile fixture

This is a synthetic, loopback-only check of the candidate cart and the actual receipt table. It deliberately does not mount an application route, sign in, save a sale, or contact Supabase. The separate disposable writer rehearsal covers SQL save/recovery. This fixture does not establish signed mobile checkout parity.

From the repository root with dependencies installed, create a disposable Next app:
```sh
fixture=$(mktemp -d)
mkdir "$fixture/app"
cp docs/release-evidence/mixed-cart-mobile-fixture.tsx "$fixture/app/"
cat > "$fixture/app/page.tsx" <<'TSX'
import MixedCartMobileFixture from "./mixed-cart-mobile-fixture";
export default function Page() { return <MixedCartMobileFixture />; }
TSX
cp package.json package-lock.json tsconfig.json "$fixture/"
ln -s "$PWD/node_modules" "$fixture/node_modules"
ln -s "$PWD/src" "$fixture/src"
cat > "$fixture/app/layout.tsx" <<'TSX'
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
TSX
(cd "$fixture" && NEXT_TELEMETRY_DISABLED=1 ./node_modules/.bin/next dev --webpack -H 127.0.0.1 -p 3721)
```

In a second terminal in the same network namespace, with Playwright available, run `node docs/release-evidence/mixed-cart-mobile-check.mjs`. Set `CHROMIUM_BIN` if using a separately installed Chromium. Stop the loopback app afterward. No production credentials or environment variables are needed.

For the database-only replay, use a disposable installation of
`@electric-sql/pglite` and set `PGLITE_ENTRY` to its local module entry.
From this checkout run both commands:

```sh
node --experimental-strip-types docs/release-evidence/rehearse-mixed-cart-writer.mjs
node --experimental-strip-types docs/release-evidence/rehearse-mixed-cart-writer.mjs --one-bottle-owed
```

The runner creates a new in-memory database, builds the reviewed payload from the
cart, and tests the exact writer and recovery. It never reads a remote connection
string. The two runs cover complete and partial empties returns respectively.

Run a third isolated case to exercise the required-deposit gate:

```sh
node --experimental-strip-types docs/release-evidence/rehearse-mixed-cart-writer.mjs --required-deposit-held
```

That case verifies the ordinary sale writer does not bypass a required deposit.
It must leave stock, the sale, and the customer's obligations unchanged across
two attempts. It does not verify the optional-deposit wrapper.

Use `--partial-tender` to exercise the named-customer money balance after a
partial payment. The fixture uses an ₦8,500 sale and ₦8,000 cash, verifies one
₦500 balance after a retry, and rejects a different tender under that request ID.
The full empties return creates no returnable-container debt.

Use `--stale-stock-held` or `--stale-price-held` to send the old reviewed
payload against a changed fixture. Both must reject without recording a sale or
changing stock or customer obligations, including a second attempt.

Use `--half-crate-plus-retail` to prove a half crate sold at wholesale and a
bottle sold at retail remain separate on one receipt. The fixture removes 11
bottles, returns no physical crate, and preserves both line amounts on retry.

## Signed fixture route (disposable only)

The repository's two-owner browser workflow provides real local Auth and the
owner-membership fixtures. In a disposable checkout only, copy
`mixed-cart-signed-fixture-page.tsx` as `page.tsx` alongside
`mixed-cart-mobile-fixture.tsx` inside
`src/app/businesses/[businessId]/mixed-cart-fixture/`. Use the same loopback env
sentinel as the existing two-owner browser workflow. No hosted credentials.

The route uses real owner membership and the owner/depot pair from the
server-verified session, not URL query parameters, to namespace the fixture cart.
Check anonymous access, an owner of this depot, and an owner of a different
depot. An owner of the other depot must not see the fixture cart for this depot,
and an ordinary visit to the fixture must not issue any sale write. This is a
signed browser boundary check, not an end-to-end deployment or sale writer test.

Set `DEPOTFLOW_MIXED_CART_SIGNED_FIXTURE=1` for the existing
`scripts/test-business-owner-browser.mjs` runner after mounting the route on the
throwaway stack. It checks the existing owner sessions and sale count. Leave
this variable unset for the normal CI path. The local fixture must never be
published or added to a normal deployment.

## Run the browser-selected lines against the disposable writer

While the loopback fixture is running, use a new temporary directory per run:

```sh
capture_dir=$(mktemp -d)
export DEPOTFLOW_MIXED_BROWSER_CAPTURE="$capture_dir/synthetic-cart.json"
node docs/release-evidence/mixed-cart-mobile-check.mjs
node --experimental-strip-types docs/release-evidence/rehearse-mixed-cart-writer.mjs
unset DEPOTFLOW_MIXED_BROWSER_CAPTURE
rm -f "$capture_dir/synthetic-cart.json"
rmdir "$capture_dir"
```

The browser stores the exact two synthetic cart lines. The writer rehearsal
imports this scoped draft, validates both modes and quantities, then saves the
reviewed lines to in-memory PostgreSQL. It checks one ₦8,500 receipt, exactly 21
bottles removed across two stock movements, and no additional effects on retry.
This bridges the browser and database fixtures through a file. It is not a test
of the signed app's HTTP save path, and never uses a production checkout.
